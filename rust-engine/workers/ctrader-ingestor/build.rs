// build.rs - No-op: protobuf types are pre-generated in src/proto_gen/
// This avoids requiring protoc on the build machine.

fn main() {
    // Protobuf types are pre-generated in src/proto_gen/
    // No build-time generation needed.
    println!("cargo:rerun-if-changed=src/proto_gen/");
}