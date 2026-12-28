//! Without this, a crate compiled before the first panel build would keep serving the "not built" page.
fn main() {
    println!("cargo:rerun-if-changed=../../ui/dist");
}
