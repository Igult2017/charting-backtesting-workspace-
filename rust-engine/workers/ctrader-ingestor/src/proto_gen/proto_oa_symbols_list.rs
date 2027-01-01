// Generated from ProtoOASymbolsList.proto
// ProtoOA Symbols List

use prost::Message;

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOASymbol {
    #[prost(string, tag = "1")]
    pub symbol_name: String,
    #[prost(int32, tag = "2")]
    pub digits: i32,
    #[prost(double, tag = "3")]
    pub pip_value: f64,
    #[prost(double, tag = "4")]
    pub contract_size: f64,
    #[prost(double, tag = "5")]
    pub min_volume: f64,
    #[prost(double, tag = "6")]
    pub max_volume: f64,
    #[prost(double, tag = "7")]
    pub step_volume: f64,
    #[prost(bool, tag = "8")]
    pub is_tradable: bool,
}

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOASymbolsListReq {
    #[prost(int64, tag = "1")]
    pub ctid_trader_account_id: i64,
}

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOASymbolsListRes {
    #[prost(message, repeated, tag = "1")]
    pub symbols: Vec<ProtoOASymbol>,
}