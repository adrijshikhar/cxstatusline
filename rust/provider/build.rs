//! The private crate is never released separately. release-please updates the
//! npm manifest, the one source of the executable and registration version.
use std::fs;
fn main() {
    let manifest = "../../package.json";
    println!("cargo:rerun-if-changed={manifest}");
    let pkg: serde_json::Value = serde_json::from_slice(&fs::read(manifest).unwrap()).unwrap();
    let version = semver::Version::parse(pkg["version"].as_str().unwrap()).unwrap();
    println!("cargo:rustc-env=CXSTATUSLINE_VERSION={version}");
}
