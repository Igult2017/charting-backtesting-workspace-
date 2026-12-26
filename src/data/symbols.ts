export type SymbolCategory = 'FX' | 'METALS' | 'INDEX' | 'CRYPTO';

export interface Symbol {
  id: string;
  name: string;
  desc: string;
  category: SymbolCategory;
  base: number;
  digits: number;
  pip: number;
  spread: number;
  contractSize: number;
  vol: number;
  dayLow: number;
  dayHigh: number;
  w52Low: number;
  w52High: number;
}

export const SYMBOLS: Symbol[] = [
  { id: 'EURUSD', name: 'EUR/USD', desc: 'Euro / US Dollar', category: 'FX', base: 1.08420, digits: 5, pip: 0.0001, spread: 0.00012, contractSize: 100000, vol: 0.0008, dayLow: 1.08110, dayHigh: 1.08690, w52Low: 1.04480, w52High: 1.12750 },
  { id: 'GBPUSD', name: 'GBP/USD', desc: 'British Pound / US Dollar', category: 'FX', base: 1.26840, digits: 5, pip: 0.0001, spread: 0.00015, contractSize: 100000, vol: 0.0010, dayLow: 1.26320, dayHigh: 1.27150, w52Low: 1.20370, w52High: 1.31420 },
  { id: 'GBPJPY', name: 'GBP/JPY', desc: 'British Pound / Japanese Yen', category: 'FX', base: 194.280, digits: 3, pip: 0.01, spread: 0.022, contractSize: 100000, vol: 0.14, dayLow: 193.450, dayHigh: 194.920, w52Low: 178.500, w52High: 208.120 },
  { id: 'AUDUSD', name: 'AUD/USD', desc: 'Australian Dollar / US Dollar', category: 'FX', base: 0.65420, digits: 5, pip: 0.0001, spread: 0.00014, contractSize: 100000, vol: 0.0007, dayLow: 0.65120, dayHigh: 0.65780, w52Low: 0.62700, w52High: 0.69420 },
  { id: 'XAUUSD', name: 'XAU/USD', desc: 'Gold Spot / US Dollar', category: 'METALS', base: 2642.50, digits: 2, pip: 0.1, spread: 0.32, contractSize: 100, vol: 2.8, dayLow: 2624.10, dayHigh: 2658.90, w52Low: 1984.20, w52High: 2790.10 },
  { id: 'NAS100', name: 'NAS100', desc: 'Nasdaq 100 Index', category: 'INDEX', base: 21480.25, digits: 2, pip: 1.0, spread: 1.5, contractSize: 1, vol: 24.5, dayLow: 21290.00, dayHigh: 21580.50, w52Low: 16210.00, w52High: 22130.00 },
  { id: 'SPX500', name: 'SPX500', desc: 'S&P 500 Index', category: 'INDEX', base: 5984.50, digits: 2, pip: 0.5, spread: 0.6, contractSize: 1, vol: 5.2, dayLow: 5942.00, dayHigh: 6008.25, w52Low: 4682.00, w52High: 6099.50 },
  { id: 'BTCUSD', name: 'BTC/USD', desc: 'Bitcoin / US Dollar', category: 'CRYPTO', base: 96420.00, digits: 2, pip: 1.0, spread: 18.0, contractSize: 1, vol: 240.0, dayLow: 94150.00, dayHigh: 97890.00, w52Low: 38500.00, w52High: 108268.00 },
  { id: 'ETHUSD', name: 'ETH/USD', desc: 'Ethereum / US Dollar', category: 'CRYPTO', base: 3420.80, digits: 2, pip: 0.5, spread: 1.4, contractSize: 1, vol: 18.5, dayLow: 3340.00, dayHigh: 3485.00, w52Low: 2110.00, w52High: 4108.00 },
];

export function findSymbol(id: string): Symbol | undefined {
  return SYMBOLS.find(s => s.id === id);
}

export function findSymbolOrDefault(id: string): Symbol {
  return findSymbol(id) ?? SYMBOLS[0];
}
