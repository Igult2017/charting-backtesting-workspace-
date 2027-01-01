// Generated from ProtoOAGetTrendbars.proto
// ProtoOA Get Trendbars (Historical Bars)

use prost::Message;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, prost::Enumeration)]
#[repr(i32)]
pub enum ProtoOATrendbarPeriod {
    PeriodM1 = 1,
    PeriodM5 = 5,
    PeriodM15 = 15,
    PeriodM30 = 30,
    PeriodH1 = 60,
    PeriodH4 = 240,
    PeriodD1 = 1440,
    PeriodW1 = 10080,
    PeriodMn1 = 43200,
}

impl ProtoOATrendbarPeriod {
    pub fn to_seconds(&self) -> i64 {
        match self {
            ProtoOATrendbarPeriod::PeriodM1 => 60,
            ProtoOATrendbarPeriod::PeriodM5 => 300,
            ProtoOATrendbarPeriod::PeriodM15 => 900,
            ProtoOATrendbarPeriod::PeriodM30 => 1800,
            ProtoOATrendbarPeriod::PeriodH1 => 3600,
            ProtoOATrendbarPeriod::PeriodH4 => 14400,
            ProtoOATrendbarPeriod::PeriodD1 => 86400,
            ProtoOATrendbarPeriod::PeriodW1 => 604800,
            ProtoOATrendbarPeriod::PeriodMn1 => 2592000,
        }
    }
}

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOAGetTrendbarsReq {
    #[prost(int64, tag = "1")]
    pub ctid_trader_account_id: i64,
    #[prost(string, tag = "2")]
    pub symbol_name: String,
    #[prost(enumeration = "ProtoOATrendbarPeriod", tag = "3")]
    pub period: i32,
    #[prost(int64, tag = "4")]
    pub from_timestamp: i64,
    #[prost(int64, tag = "5")]
    pub to_timestamp: i64,
}

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOATrendbar {
    #[prost(int64, tag = "1")]
    pub timestamp: i64,
    #[prost(double, tag = "2")]
    pub open: f64,
    #[prost(double, tag = "3")]
    pub high: f64,
    #[prost(double, tag = "4")]
    pub low: f64,
    #[prost(double, tag = "5")]
    pub close: f64,
    #[prost(double, tag = "6")]
    pub volume: f64,
}

#[derive(Clone, PartialEq, Message)]
pub struct ProtoOAGetTrendbarsRes {
    #[prost(message, repeated, tag = "1")]
    pub trendbars: Vec<ProtoOATrendbar>,
    #[prost(int64, tag = "2")]
    pub from_timestamp: i64,
    #[prost(int64, tag = "3")]
    pub to_timestamp: i64,
}