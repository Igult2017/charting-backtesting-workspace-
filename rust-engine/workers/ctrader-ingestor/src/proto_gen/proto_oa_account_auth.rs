// Generated from ProtoOAAccountAuth.proto
// ProtoOA Account Authentication

use prost::Message;

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOAAccountAuthReq {
    #[prost(int64, tag = "1")]
    pub ctid_trader_account_id: i64,
    #[prost(string, tag = "2")]
    pub access_token: String,
}

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOAAccountAuthRes {
    // Account info response - empty for now
}