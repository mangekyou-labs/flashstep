//! The Crank's TypeScript mirror reads the same file; both must agree with the worked values
//! (generated independently with Python's `math.erf`).
use game_day_math::above_cap::*;
use serde_json::Value;

#[test]
fn plans_match_the_golden_file() {
    let cases: Vec<Value> = serde_json::from_str(include_str!("above_cap_golden.json")).unwrap();
    assert!(cases.len() > 300);
    for c in &cases {
        let f = &c["facts"];
        let facts = OpenFacts {
            cap_now_usd: f["capNowUsd"].as_f64().unwrap(),
            var_per_sec: f["varPerSec"].as_f64().unwrap(),
            time_left_secs: f["timeLeftSecs"].as_f64().unwrap(),
            quote_usdc: f["quoteUsdc"].as_u64().unwrap(),
        };
        let got = plan_pair(&facts, c["menuBps"].as_u64().unwrap() as u32);
        match (&c["expected"], got) {
            (Value::String(s), Err(e)) => assert_eq!(s, &format!("{e:?}"), "{c}"),
            (Value::Object(o), Ok(p)) => {
                for (k, s) in [("low", p.low), ("high", p.high)] {
                    assert_eq!(o[k]["menuBps"].as_u64().unwrap(), u64::from(s.menu_bps), "{c}");
                    assert_eq!(o[k]["thresholdUsd"].as_f64().unwrap(), s.threshold_usd, "{c}");
                    assert_eq!(o[k]["seedBps"].as_u64().unwrap(), u64::from(s.seed_bps), "{c}");
                    assert_eq!(o[k]["capUsdc"].as_u64().unwrap(), s.cap_usdc, "{c}");
                }
            }
            (want, got) => panic!("want {want}, got {got:?}: {c}"),
        }
    }
}
