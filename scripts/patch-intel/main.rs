use morphic::kv3::{self, Node, Val, Value};
use std::{env, fs};
const FIELD: &str = "m_MeleeImpactParticle";
const EFFECT: &str = "particles/abilities/melee/melee_impact_heavy.vpcf";

// Copy only the added leaf, including its resource flag. Preserve the stock
// array framing, scalar widths, order and all existing members.
fn transplant(a: &mut Val, b: &Val) -> usize {
    match (a, b) {
        (Val::Object(x), Val::Object(y)) => {
            let mut edits = 0;
            for (i, (key, node)) in y.iter().enumerate() {
                if let Some((_, old)) = x.iter_mut().find(|(k, _)| k == key) {
                    edits += transplant(&mut old.val, &node.val);
                } else if key == FIELD && node.to_value() == Value::String(EFFECT.into()) {
                    x.insert(i.min(x.len()), (key.clone(), node.clone()));
                    edits += 1;
                }
            }
            edits
        }
        (Val::Array(x), Val::Array(y)) if x.len() == y.len() => x
            .iter_mut()
            .zip(y)
            .map(|(a, b)| transplant(&mut a.val, &b.val))
            .sum(),
        (Val::Typed { items: x, .. }, Val::Typed { items: y, .. }) if x.len() == y.len() => {
            x.iter_mut().zip(y).map(|(a, b)| transplant(a, b)).sum()
        }
        _ => 0,
    }
}
fn decode(bytes: &[u8]) -> kv3::Document {
    kv3::decode_lossless(&morphic::kv3_resource_data_block(bytes).unwrap()).unwrap()
}
fn member<'a>(node: &'a mut Node, key: &str) -> &'a mut Node {
    let Val::Object(rows) = &mut node.val else {
        panic!("expected object")
    };
    assert_eq!(rows.iter().filter(|(k, _)| k == key).count(), 1);
    &mut rows.iter_mut().find(|(k, _)| k == key).unwrap().1
}
fn main() {
    let args: Vec<_> = env::args().collect();
    let bytes = fs::read(&args[1]).unwrap();
    let mut stock = decode(&bytes);
    let plan: Vec<(String, String, Vec<String>)> =
        serde_json::from_slice(&fs::read(&args[2]).unwrap()).unwrap();
    for (kind, file, keys) in plan {
        let mut src = decode(&fs::read(file).unwrap());
        for key in keys {
            let a = member(&mut stock.root, &key);
            let b = member(&mut src.root, &key);
            match kind.as_str() {
                "melee" => {
                    assert!(key.contains("melee"));
                    assert_eq!(transplant(&mut a.val, &b.val), 1);
                    assert_eq!(a.to_value(), b.to_value(), "unexpected edits in {key}");
                }
                "event" => *a = b.clone(),
                _ => panic!("unsupported edit"),
            }
        }
    }
    let result =
        morphic::replace_resource_data_block(&bytes, &kv3::encode_v5(&stock).unwrap()).unwrap();
    assert_eq!(decode(&result).root, stock.root, "wire round trip failed");
    fs::write(&args[3], result).unwrap();
}
