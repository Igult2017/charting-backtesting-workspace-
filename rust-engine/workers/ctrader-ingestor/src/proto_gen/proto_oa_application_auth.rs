// Generated from ProtoOAApplicationAuth.proto
// ProtoOA Application Authentication

use prost::Message;

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOAApplicationAuthReq {
    #[prost(string, tag = "1")]
    pub client_id: String,
    #[prost(string, tag = "2")]
    pub client_secret: String,
}

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOAApplicationAuthRes {
    #[prost(string, tag = "1")]
    pub access_token: String,
    #[prost(int64, tag = "2")]
    pub expires_in: i64,
}