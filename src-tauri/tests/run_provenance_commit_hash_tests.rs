//! Regression tests for `RunProvenance::commit_hash_from_build_id` (Card `C3 COMMIT-HASH-FIX`).
//!
//! Ensures `ANIMA_BUILD_ID` revision extraction works for both release and pre-release versions
//! containing hyphens (e.g. `0.9.0-rc.1+<sha>.src-...`), explicit `ANIMA_BUILD_ID` suffixes,
//! `'unknown'` git fallback builds, and build IDs without a `'+'` separator.

use anima_engine_lib::core::telemetry_export::RunProvenance;

const SAMPLE_SHA_40: &str = "283bd659e68578a3eb2fb96981d74d11bee3308d";

#[test]
fn extracts_40_hex_revision_from_standard_release_build_id() {
    let build_id =
        "0.1.0+283bd659e68578a3eb2fb96981d74d11bee3308d.src-0123456789abcdef.cfg-fedcba9876543210";
    assert_eq!(
        RunProvenance::commit_hash_from_build_id(build_id),
        SAMPLE_SHA_40
    );
}

#[test]
fn extracts_40_hex_revision_from_prerelease_rc_build_id() {
    let build_id = "0.9.0-rc.1+283bd659e68578a3eb2fb96981d74d11bee3308d.src-0123456789abcdef.cfg-fedcba9876543210";
    assert_eq!(
        RunProvenance::commit_hash_from_build_id(build_id),
        SAMPLE_SHA_40
    );
}

#[test]
fn extracts_unknown_when_git_revision_is_unavailable() {
    let build_id = "0.1.0+unknown.src-0123456789abcdef.cfg-fedcba9876543210";
    assert_eq!(
        RunProvenance::commit_hash_from_build_id(build_id),
        "unknown"
    );
}

#[test]
fn extracts_explicit_build_suffix_with_hyphen() {
    let build_id = "0.9.0-rc.1+ci-42";
    assert_eq!(RunProvenance::commit_hash_from_build_id(build_id), "ci-42");
}

#[test]
fn falls_back_to_anima_head_when_plus_separator_is_absent() {
    assert_eq!(
        RunProvenance::commit_hash_from_build_id("0.9.0-rc.1"),
        "anima-head"
    );
    assert_eq!(
        RunProvenance::commit_hash_from_build_id("0.1.0"),
        "anima-head"
    );
    assert_eq!(RunProvenance::commit_hash_from_build_id(""), "anima-head");
}

#[test]
fn run_provenance_new_uses_commit_hash_from_build_id() {
    let prov = RunProvenance::new(12345, 500);
    assert_eq!(
        prov.commit_hash,
        RunProvenance::commit_hash_from_build_id(&prov.build_id)
    );
    assert!(!prov.commit_hash.contains('+'));
    assert!(!prov.commit_hash.contains(".src"));
}
