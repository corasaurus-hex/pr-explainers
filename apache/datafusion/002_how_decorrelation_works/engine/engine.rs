// SPDX-License-Identifier: Apache-2.0

use datafusion::arrow::array::Array;
use datafusion::arrow::util::display::array_value_to_string;
use datafusion::common::display::PlanType;
use datafusion::common::{DataFusionError, Result};
use datafusion::execution::{
    context::SQLOptions,
    disk_manager::{DiskManagerBuilder, DiskManagerMode},
    runtime_env::RuntimeEnvBuilder,
};
use datafusion::logical_expr::{LogicalPlan, LogicalPlanBuilder};
use datafusion::physical_plan::{displayable, execute_stream};
use datafusion::prelude::{SessionConfig, SessionContext};
use datafusion::sql::sqlparser::dialect::dialect_from_str;
use datafusion::sql::sqlparser::tokenizer::{Token, Tokenizer};
use datafusion::sql::unparser::plan_to_sql;
use futures::TryStreamExt;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

const PREVIEW: usize = 200;

fn format_sql(sql: String, dialect: &str) -> String {
    let options = sqlformat::FormatOptions {
        joins_as_top_level: true,
        max_inline_block: 36,
        max_inline_arguments: Some(60),
        max_inline_top_level: Some(60),
        dialect: if dialect == "PostgreSQL" {
            sqlformat::Dialect::PostgreSql
        } else {
            sqlformat::Dialect::Generic
        },
        ..Default::default()
    };
    let formatted = sqlformat::format(&sql, &sqlformat::QueryParams::None, &options);
    // The formatter has its own lexer. Only accept whitespace changes as seen
    // by DataFusion, even when the original statement cannot be planned again.
    let Some(parser) = dialect_from_str(dialect) else {
        return sql;
    };
    let tokens = |text: &str| {
        Tokenizer::new(parser.as_ref(), text)
            .tokenize()
            .map(|tokens| {
                tokens
                    .into_iter()
                    .filter(|t| !matches!(t, Token::Whitespace(_)))
            })
    };
    if let (Ok(before), Ok(after)) = (tokens(&sql), tokens(&formatted))
        && before.eq(after)
    {
        return formatted;
    }
    sql
}

// The worker owns this runtime. Terminating it can cancel even a synchronous plan.
#[wasm_bindgen]
pub fn run(sql: &str, top_down: Option<bool>, dialect: &str) -> String {
    let mut output = json!({
        "revision": include_str!("revision.txt"),
        "topDown": top_down,
        "dialect": dialect,
    });
    let result = tokio::runtime::Builder::new_current_thread()
        .build()
        .map_err(DataFusionError::from)
        .and_then(|rt| rt.block_on(query(sql, top_down, dialect, &mut output)));
    if let Err(error) = result {
        output["error"] = json!(error.to_string());
    }
    output.to_string()
}

async fn query(sql: &str, top_down: Option<bool>, dialect: &str, output: &mut Value) -> Result<()> {
    let mut config = SessionConfig::new().with_target_partitions(1);
    config
        .options_mut()
        .set("datafusion.sql_parser.dialect", dialect)?;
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
    let plan = state.create_logical_plan(sql).await?;
    let options = SQLOptions::new()
        .with_allow_ddl(false)
        .with_allow_dml(false)
        .with_allow_copy(false)
        .with_allow_statements(false);
    options.verify_plan(&plan)?;

    // The verbose explain path records each rule *and* retains the final plan.
    // Run that plan directly so a second optimizer pass cannot change the example.
    let explain = LogicalPlanBuilder::from(plan)
        .explain(true, false)?
        .build()?;
    let LogicalPlan::Explain(mut explain) = state.optimize(&explain)? else {
        return Err(DataFusionError::Internal("Expected an explain plan".into()));
    };
    // On failure EXPLAIN puts the error in its last entry, with the error's
    // context in the rule name. Only earlier entries are actual plans.
    if !explain.logical_optimization_succeeded {
        let failure = explain.stringified_plans.pop().ok_or_else(|| {
            DataFusionError::Internal("No diagnostic for failed optimization".into())
        })?;
        let message = match failure.plan_type {
            PlanType::AnalyzedLogicalPlan {
                analyzer_name: context,
            }
            | PlanType::OptimizedLogicalPlan {
                optimizer_name: context,
            } => {
                format!("{context}\ncaused by\n{}", failure.plan)
            }
            _ => failure.plan.to_string(),
        };
        output["error"] = json!(message);
    }
    let mut stages = vec![];
    let mut previous = None;
    for stage in &explain.stringified_plans {
        let plan = stage.plan.trim_end();
        if previous != Some(plan) {
            stages.push(json!([stage.plan_type.to_string(), plan]));
            previous = Some(plan);
        }
    }
    output["stages"] = Value::Array(stages);
    if !explain.logical_optimization_succeeded {
        return Ok(());
    }
    output["optimized"] = json!(explain.plan.display_indent().to_string());
    match plan_to_sql(&explain.plan) {
        Ok(statement) => {
            // A SQL rendering may reference an internal alias or use syntax
            // the selected parser rejects. Keep that separate from execution.
            let generated = format_sql(statement.to_string(), dialect);
            let check = async {
                let plan = state.create_logical_plan(&generated).await?;
                options.verify_plan(&plan)?;
                state.create_physical_plan(&plan).await
            };
            if let Err(error) = check.await {
                output["replanError"] = json!(error.to_string());
            }
            output["sql"] = json!(generated);
        }
        Err(error) => output["sqlError"] = json!(error.to_string()),
    }

    let physical = state
        .query_planner()
        .create_physical_plan(&explain.plan, &state)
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
