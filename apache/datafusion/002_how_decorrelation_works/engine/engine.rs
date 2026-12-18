// SPDX-License-Identifier: Apache-2.0

use std::ops::ControlFlow;

use datafusion::arrow::array::Array;
use datafusion::arrow::util::display::array_value_to_string;
use datafusion::common::config::Dialect;
use datafusion::common::display::PlanType;
use datafusion::common::tree_node::TreeNodeRecursion;
use datafusion::common::{DataFusionError, Result};
use datafusion::execution::{
    SessionState,
    context::SQLOptions,
    disk_manager::{DiskManagerBuilder, DiskManagerMode},
    runtime_env::RuntimeEnvBuilder,
};
use datafusion::logical_expr::LogicalPlan;
use datafusion::physical_plan::{displayable, execute_stream};
use datafusion::prelude::{SessionConfig, SessionContext};
use datafusion::sql::parser::Statement;
use datafusion::sql::sqlparser::ast::{self, Visit, Visitor};
use datafusion::sql::sqlparser::dialect::{GenericDialect, PostgreSqlDialect};
use datafusion::sql::sqlparser::tokenizer::{Token, Tokenizer};
use datafusion::sql::unparser::Unparser;
use futures::TryStreamExt;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

const PREVIEW: usize = 200;

struct MaterializedCtes(Vec<String>);

impl Visitor for MaterializedCtes {
    type Break = ();

    fn pre_visit_query(&mut self, query: &ast::Query) -> ControlFlow<()> {
        if let Some(with) = &query.with {
            for cte in &with.cte_tables {
                if cte.materialized == Some(ast::CteAsMaterialized::Materialized) {
                    self.0.push(cte.alias.name.to_string());
                }
            }
        }
        ControlFlow::Continue(())
    }
}

fn materialized_ctes(statement: &ast::Statement) -> Vec<String> {
    let mut ctes = MaterializedCtes(vec![]);
    let _ = statement.visit(&mut ctes);
    ctes.0
}

async fn plan_sql(state: &SessionState, sql: &str) -> Result<LogicalPlan> {
    let statement = match state.sql_to_statement(sql, &Dialect::Generic) {
        // These revisions only parse AS MATERIALIZED in PostgreSQL mode.
        // Require a real CTE, even inside a derived table. Never retry planning.
        Err(error @ DataFusionError::SQL(..)) => {
            match state.sql_to_statement(sql, &Dialect::PostgreSQL) {
                Ok(Statement::Statement(stmt)) if !materialized_ctes(&stmt).is_empty() => {
                    Statement::Statement(stmt)
                }
                _ => return Err(error),
            }
        }
        result => result?,
    };
    state.statement_to_plan(statement).await
}

fn format_sql(sql: String, materialized: bool) -> String {
    let options = sqlformat::FormatOptions {
        joins_as_top_level: true,
        max_inline_block: 36,
        max_inline_arguments: Some(60),
        max_inline_top_level: Some(60),
        dialect: if materialized {
            sqlformat::Dialect::PostgreSql
        } else {
            sqlformat::Dialect::Generic
        },
        ..Default::default()
    };
    let formatted = sqlformat::format(&sql, &sqlformat::QueryParams::None, &options);
    // A generated table alias can push the comparison off a phone screen.
    // For a derived table, sqlformat may put JOIN on the preceding line.
    // The ON clause then follows either an inline subquery or its closing line.
    let separated = formatted
        .split('\n')
        .map(|line| {
            if let Some((source, predicate)) = line.split_once(" ON ")
                && (source.contains(" JOIN ") || source.trim_start().starts_with(['(', ')']))
            {
                let indent = &line[..line.len() - line.trim_start().len()];
                format!("{source}\n{indent}  ON {predicate}")
            } else {
                line.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    // The formatter has its own lexer. Only accept whitespace changes as seen
    // by DataFusion, even when the original statement cannot be planned again.
    let parser: &dyn datafusion::sql::sqlparser::dialect::Dialect = if materialized {
        &PostgreSqlDialect {}
    } else {
        &GenericDialect
    };
    let tokens = |text: &str| {
        Tokenizer::new(parser, text).tokenize().map(|mut tokens| {
            tokens.retain(|t| !matches!(t, Token::Whitespace(_)));
            tokens
        })
    };
    if let Ok(before) = tokens(&sql) {
        if separated != formatted && tokens(&separated).is_ok_and(|after| before == after) {
            return separated;
        }
        if tokens(&formatted).is_ok_and(|after| before == after) {
            return formatted;
        }
    }
    sql
}

fn render_stage(plan: &LogicalPlan, stage: &mut Value) -> Result<()> {
    let mut joins = vec![];
    let mut null_aware = false;
    plan.apply_with_subqueries(|node| {
        if let LogicalPlan::Join(join) = node {
            joins.push(join.join_type);
            null_aware |= join.null_aware;
        }
        Ok(TreeNodeRecursion::Continue)
    })?;
    stage["joins"] = json!(joins.iter().map(ToString::to_string).collect::<Vec<_>>());
    stage["nullAware"] = json!(null_aware);

    let writer = Unparser::default();
    #[cfg(feature = "explicit-joins")]
    let writer = writer.with_explicit_joins(true);
    let statement = writer.plan_to_sql(plan)?;
    let ctes = materialized_ctes(&statement);
    let sql = statement.to_string();
    #[cfg(feature = "explicit-joins")]
    if joins.iter().any(|kind| {
        use datafusion::logical_expr::JoinType::*;
        matches!(kind, LeftSemi | RightSemi | LeftAnti | RightAnti)
    }) && let Ok(portable) = Unparser::default()
        .plan_to_sql(plan)
        .map(|stmt| stmt.to_string())
        && portable != sql
    {
        stage["portableSql"] = json!(format_sql(portable, !ctes.is_empty()));
    }
    stage["materializedCtes"] = json!(ctes);
    stage["sql"] = json!(format_sql(sql, !ctes.is_empty()));
    Ok(())
}

// EXPLAIN retains text. Observe the same rules on the playground's bounded
// inputs so the SQL writer gets a LogicalPlan, including intermediate states.
fn optimize(
    state: &SessionState,
    plan: LogicalPlan,
    stages: &mut Vec<Value>,
) -> Result<LogicalPlan> {
    let mut observe = |kind: PlanType, current: &LogicalPlan| {
        let text = current.display_indent().to_string();
        if stages.last().is_some_and(|last| last["plan"] == text) {
            return;
        }
        let mut stage = json!({"rule": kind.to_string(), "plan": text});
        if let Err(error) = render_stage(current, &mut stage) {
            stage["sqlError"] = json!(error.to_string());
        }
        stages.push(stage);
    };
    observe(PlanType::InitialLogicalPlan, &plan);
    let analyzed =
        state
            .analyzer()
            .execute_and_check(plan, state.config_options(), |current, rule| {
                observe(
                    PlanType::AnalyzedLogicalPlan {
                        analyzer_name: rule.name().into(),
                    },
                    current,
                )
            })?;
    observe(PlanType::FinalAnalyzedLogicalPlan, &analyzed);
    let optimized = state
        .optimizer()
        .optimize(analyzed, state, |current, rule| {
            observe(
                PlanType::OptimizedLogicalPlan {
                    optimizer_name: rule.name().into(),
                },
                current,
            )
        })?;
    observe(PlanType::FinalLogicalPlan, &optimized);
    Ok(optimized)
}

// The worker owns this runtime. Terminating it can cancel even a synchronous plan.
#[wasm_bindgen]
pub fn run(sql: &str, top_down: Option<bool>) -> String {
    let mut output = json!({
        "revision": include_str!("revision.txt"),
        "topDown": top_down,
    });
    let result = tokio::runtime::Builder::new_current_thread()
        .build()
        .map_err(DataFusionError::from)
        .and_then(|rt| rt.block_on(query(sql, top_down, &mut output)));
    if let Err(error) = result {
        output["error"] = json!(error.to_string());
    }
    output.to_string()
}

async fn query(sql: &str, top_down: Option<bool>, output: &mut Value) -> Result<()> {
    let mut config = SessionConfig::new().with_target_partitions(1);
    if let Some(enabled) = top_down {
        config.options_mut().set(
            "datafusion.optimizer.enable_top_down_decorrelation",
            if enabled { "true" } else { "false" },
        )?;
    }
    let runtime = RuntimeEnvBuilder::new()
        .with_disk_manager_builder(
            DiskManagerBuilder::default().with_mode(DiskManagerMode::Disabled),
        )
        .with_memory_limit(64 * 1024 * 1024, 1.0)
        .build_arc()?;
    let ctx = SessionContext::new_with_config_rt(config, runtime);
    // Only the two fixed CREATE TABLE statements from the guide can write.
    for statement in include_str!("tables.sql").split_terminator(';') {
        if !statement.trim().is_empty() {
            ctx.sql(statement).await?.collect().await?;
        }
    }
    let state = ctx.state();
    let plan = plan_sql(&state, sql).await?;
    let options = SQLOptions::new()
        .with_allow_ddl(false)
        .with_allow_dml(false)
        .with_allow_copy(false)
        .with_allow_statements(false);
    options.verify_plan(&plan)?;

    let mut stages = vec![];
    let optimized = optimize(&state, plan, &mut stages);
    // A planning error in the SQL rendering belongs to that step alone.
    // Only the final plan from the observer pipeline supplies rows.
    for stage in &mut stages {
        if let Some(sql) = stage["sql"].as_str() {
            let check = async {
                let input = plan_sql(&state, sql).await?;
                options.verify_plan(&input)?;
                state.create_physical_plan(&input).await
            };
            if let Err(error) = check.await {
                stage["replanError"] = json!(error.to_string());
            }
        }
    }
    output["stages"] = Value::Array(stages);
    let optimized = match optimized {
        Ok(plan) => plan,
        Err(DataFusionError::Context(context, error)) => {
            output["error"] = json!(format!("{context}\ncaused by\n{error}"));
            return Ok(());
        }
        Err(error) => return Err(error),
    };
    output["optimized"] = json!(optimized.display_indent().to_string());
    let physical = state
        .query_planner()
        .create_physical_plan(&optimized, &state)
        .await?;
    output["physical"] = json!(
        displayable(physical.as_ref())
            .indent(false)
            .to_string()
            .trim_end()
    );
    let schema = physical.schema();
    output["columns"] = json!(schema.fields().iter().map(|f| f.name()).collect::<Vec<_>>());
    output["types"] = json!(
        schema
            .fields()
            .iter()
            .map(|f| f.data_type().to_string())
            .collect::<Vec<_>>()
    );
    let mut stream = execute_stream(physical, ctx.task_ctx())?;
    let mut rows = vec![];
    let mut bytes = 0;
    'batches: while let Some(batch) = stream.try_next().await? {
        // A NullArray or a dictionary can contain nulls without a physical null bitmap.
        let nulls = batch
            .columns()
            .iter()
            .map(|array| array.logical_nulls())
            .collect::<Vec<_>>();
        for i in 0..batch.num_rows() {
            if rows.len() == PREVIEW {
                output["truncated"] = json!(true);
                break 'batches;
            }
            let mut row = vec![];
            for (array, mask) in batch.columns().iter().zip(&nulls) {
                // Preserve SQL NULL and integers outside JS's safe range.
                let cell = if mask.as_ref().is_some_and(|mask| mask.is_null(i)) {
                    Value::Null
                } else {
                    let text = array_value_to_string(array, i)?;
                    bytes += text.len();
                    if bytes > 2_000_000 {
                        return Err(DataFusionError::ResourcesExhausted(
                            "The preview exceeds 2 MB. Select fewer rows or columns.".into(),
                        ));
                    }
                    Value::String(text)
                };
                row.push(cell);
            }
            rows.push(Value::Array(row));
        }
    }
    output["rows"] = Value::Array(rows);
    Ok(())
}
