//! A fixed input for comparing spill reservations before and after zero-column replay.
//! Save this file as datafusion/core/examples/replay_probe.rs in a DataFusion checkout.
//! Run cargo run --profile ci -p datafusion --example replay_probe from its root.

use datafusion::{
    arrow::{
        array::{Array, BooleanArray, Int64Array},
        datatypes::{DataType, Field, Schema, SchemaRef},
        record_batch::RecordBatch,
    },
    catalog::streaming::StreamingTable,
    common::Result,
    execution::{
        SendableRecordBatchStream, TaskContext,
        disk_manager::DiskManagerBuilder,
        memory_pool::{
            GreedyMemoryPool, MemoryConsumer, MemoryLimit, MemoryPool, MemoryReservation,
        },
        runtime_env::RuntimeEnvBuilder,
    },
    physical_plan::{
        collect, execution_plan::reset_plan_states, stream::RecordBatchStreamAdapter,
        streaming::PartitionStream,
    },
    prelude::*,
};
use futures::stream;
use std::{
    fmt,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering::SeqCst},
    },
};

const BATCHES: usize = 64;
const ROWS: usize = 1024;

// Forward every allocation to the ordinary pool. Only replay requests appear in the trace.
#[derive(Debug)]
struct Observed(GreedyMemoryPool);

impl fmt::Display for Observed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.0, f)
    }
}

impl MemoryPool for Observed {
    fn name(&self) -> &str {
        self.0.name()
    }
    fn register(&self, consumer: &MemoryConsumer) {
        self.0.register(consumer)
    }
    fn unregister(&self, consumer: &MemoryConsumer) {
        self.0.unregister(consumer)
    }
    fn grow(&self, r: &MemoryReservation, bytes: usize) {
        self.0.grow(r, bytes)
    }
    fn shrink(&self, r: &MemoryReservation, bytes: usize) {
        self.0.shrink(r, bytes)
    }
    fn try_grow(&self, r: &MemoryReservation, bytes: usize) -> Result<()> {
        let used = self.0.reserved();
        let granted = self.0.try_grow(r, bytes);
        if r.consumer().name() == "MaterializedCte[__datafusion_mark_input] replay" {
            println!("request {used} {bytes} {}", granted.is_ok());
        }
        granted
    }
    fn reserved(&self) -> usize {
        self.0.reserved()
    }
    fn memory_limit(&self) -> MemoryLimit {
        self.0.memory_limit()
    }
}

#[derive(Debug, Default)]
struct Calls {
    opens: AtomicUsize,
    reads: AtomicUsize,
    releases: AtomicUsize,
    offset: AtomicUsize,
}

#[derive(Debug)]
struct Feed {
    schema: SchemaRef,
    calls: Arc<Calls>,
}

struct Reader(Arc<Calls>);
impl Drop for Reader {
    fn drop(&mut self) {
        self.0.releases.fetch_add(1, SeqCst);
    }
}

impl PartitionStream for Feed {
    fn schema(&self) -> &SchemaRef {
        &self.schema
    }
    fn execute(&self, _: Arc<TaskContext>) -> SendableRecordBatchStream {
        self.calls.opens.fetch_add(1, SeqCst);
        let reader = Reader(Arc::clone(&self.calls));
        let offset = reader.0.offset.load(SeqCst);
        let schema = Arc::clone(&self.schema);
        let batches = (1..=BATCHES).map(move |i| {
            let mut values = vec![0i64; ROWS];
            values[0] = (i + offset) as i64;
            reader.0.reads.fetch_add(1, SeqCst);
            Ok(RecordBatch::try_new(
                Arc::clone(&schema),
                vec![Arc::new(Int64Array::from(values))],
            )?)
        });
        Box::pin(RecordBatchStreamAdapter::new(
            Arc::clone(&self.schema),
            stream::iter(batches),
        ))
    }
}

async fn measure(partitions: usize, operator: &str, quota_kib: usize) -> Result<()> {
    let mut config = SessionConfig::new()
        .with_target_partitions(partitions)
        .with_batch_size(16);
    config.options_mut().optimizer.enable_top_down_decorrelation = true;
    let mut disk = DiskManagerBuilder::default();
    disk.set_max_temp_directory_size(8 << 20);
    let runtime = RuntimeEnvBuilder::new()
        .with_memory_pool(Arc::new(Observed(GreedyMemoryPool::new(quota_kib << 10))))
        .with_disk_manager_builder(disk)
        .build_arc()?;
    let ctx = SessionContext::new_with_config_rt(config, Arc::clone(&runtime));
    let schema = Arc::new(Schema::new(vec![Field::new("k", DataType::Int64, false)]));
    let calls = Arc::new(Calls::default());
    let feed = Feed {
        schema: Arc::clone(&schema),
        calls: Arc::clone(&calls),
    };
    ctx.register_table(
        "feed",
        Arc::new(StreamingTable::try_new(schema, vec![Arc::new(feed)])?),
    )?;
    let sql = format!(
        "SELECT x, CASE WHEN x > 0 THEN
          (o.x + o.x / (1025 - o.x)) {operator}
              (SELECT i.k FROM feed i WHERE i.k < (1025 - o.x))
        END AS answer
        FROM (VALUES (7), (7), (1), (1024)) o(x)"
    );
    let mut plan = ctx.sql(&sql).await?.create_physical_plan().await?;
    let mut passed = false;
    for (run, offset) in [0, 2000, 0].into_iter().enumerate() {
        if run != 0 {
            plan = reset_plan_states(plan)?;
        }
        calls.offset.store(offset, SeqCst);
        println!("run {}", run + 1);
        let batches = match collect(Arc::clone(&plan), ctx.task_ctx()).await {
            Ok(batches) => batches,
            Err(e) => {
                let message = e.to_string();
                if !message.contains("allocate")
                    || !message
                        .contains("MaterializedCte[__datafusion_mark_input] replay")
                {
                    return Err(e);
                }
                println!("exhausted");
                break;
            }
        };
        let mut actual = Vec::new();
        for batch in batches {
            let key = batch
                .column(0)
                .as_any()
                .downcast_ref::<Int64Array>()
                .unwrap();
            let answer = batch
                .column(1)
                .as_any()
                .downcast_ref::<BooleanArray>()
                .unwrap();
            assert_eq!(key.null_count() + answer.null_count(), 0);
            actual.extend((0..batch.num_rows()).map(|i| (key.value(i), answer.value(i))));
        }
        actual.sort_unstable();
        // Every list contains zero. Only the unshifted batches contain keys 1 and 7.
        let expected = [1, 7, 7, 1024].map(|x| {
            let found = offset == 0 && x <= BATCHES as i64;
            let value = match operator {
                "IN" => found,
                "NOT IN" | "<> ALL" => !found,
                "> ANY" => true,
                _ => unreachable!(),
            };
            (x, value)
        });
        assert_eq!(actual, expected, "{sql}");
        assert_eq!(calls.opens.load(SeqCst), run + 1);
        assert_eq!(calls.reads.load(SeqCst), BATCHES * (run + 1));
        assert_eq!(calls.releases.load(SeqCst), run + 1);
        passed = run == 2;
    }
    drop((plan, ctx));
    tokio::time::timeout(std::time::Duration::from_secs(3), async {
        while runtime.memory_pool.reserved() > 0
            || runtime.spilling_progress().active_files_count > 0
            || runtime.spilling_progress().current_bytes > 0
            || calls.releases.load(SeqCst) != calls.opens.load(SeqCst)
        {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("resources still reserved");
    println!(
        "result {passed} {} {} {}",
        calls.opens.load(SeqCst),
        calls.reads.load(SeqCst),
        calls.releases.load(SeqCst)
    );
    Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    for partitions in [1, 3] {
        for op in ["IN", "NOT IN", "> ANY", "<> ALL"] {
            for quota in [64, 128, 256, 384, 512, 576, 640, 768, 1024, 2048] {
                println!("case {partitions} {quota} {op}");
                measure(partitions, op, quota).await?;
            }
        }
    }
    Ok(())
}
