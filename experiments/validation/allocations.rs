//! Optional single-test probe. Compile *only in a private copy*, as a child
//! of server.rs. No network, server files, timings or changes to the protocol.
use super::*;
use stats_alloc::{INSTRUMENTED_SYSTEM, Region, StatsAlloc};
use std::alloc::System;

#[global_allocator]
static COUNTER: &StatsAlloc<System> = &INSTRUMENTED_SYSTEM;

#[tokio::test]
async fn scenario_allocations() {
    let cfg: Config = serde_json::from_value(json!({
        "host":"127.0.0.1","auth":"offline","players":["LabAlice","LabBob"],"version":"26.4.1"
    }))
    .unwrap();
    let server = Server::new(cfg, None).unwrap();
    let ct = CancellationToken::new();
    for player in &server.players {
        let mut s = player.state();
        s.connected = true;
        s.position = Some([0., 64., 0.]);
        s.dimension = "minecraft:overworld".into();
        s.inventory.player.synced = true;
        s.inventory.player.slots = vec![None; 46];
        s.health = Some((20., 20));
    }
    let checks = [
        json!({"op":"dimension","name":"overworld"}),
        json!({"op":"health","min":1}),
        json!({"op":"inventory","item":"stone","count":0}),
    ];
    for size in [2, 24] {
        let steps: Vec<_> = (0..size)
            .map(|i| {
                json!({"player":if i%2==0 {"LabAlice"} else {"LabBob"},
                "together":format!("g{}",i/2),"expect":checks[(i/2)%checks.len()]})
            })
            .collect();
        for details in [true, false] {
            let mut rows = Vec::with_capacity(512);
            let mut input = json!({"steps":steps,"details":details});
            for i in 0..544 {
                input["requestId"] = format!("p-{size}-{details}-{i}").into();
                let text = input.to_string();
                let region = Region::new(COUNTER);
                let args = serde_json::from_str(&text).unwrap();
                let reply = server.execute("mc_scenario", args, &ct).await.unwrap();
                assert_eq!(reply["completed"], size);
                let body = rmcp::model::CallToolResult::structured(reply);
                std::hint::black_box(serde_json::to_vec(&body).unwrap());
                drop(body);
                let stats = region.change();
                if i >= 32 {
                    rows.push([
                        stats.allocations,
                        stats.reallocations,
                        stats.bytes_allocated,
                    ]);
                }
            }
            let median: [usize; 3] = std::array::from_fn(|i| {
                rows.sort_unstable_by_key(|row| row[i]);
                rows[255][i]
            });
            println!("steps={size} details={details} alloc/realloc/bytes={median:?}");
        }
    }
}
