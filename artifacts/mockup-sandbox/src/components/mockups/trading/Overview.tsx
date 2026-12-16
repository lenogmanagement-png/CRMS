import { useEffect, useState } from 'react';
import './_group.css';
import './Overview.css';
import snapshot from './_data.json';

const money = (value: number) => new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR', minimumFractionDigits: 2 }).format(value);
const compact = (value: number) => value >= 1000000 ? `${(value / 1000000).toFixed(2)}m` : value >= 1000 ? `${(value / 1000).toFixed(0)}k` : `${value.toFixed(0)}`;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
type Entity = keyof typeof snapshot;
const quoteSamples = [
  { ref: 'DEMO-QT-026', entity: 'lsb', client: 'Example client A', title: 'Valve replacement package', date: '2026-12-03', amount: 87450, status: 'Won', po: 'DEMO-PO-014', owner: 'Sales team' },
  { ref: 'DEMO-QT-025', entity: 'lsb', client: 'Example client B', title: 'Instrumentation supply', date: '2026-12-09', amount: 52860, status: 'Won', po: 'DEMO-PO-013', owner: 'Sales team' },
  { ref: 'DEMO-QT-024', entity: 'lsb', client: 'Example client C', title: 'Pump maintenance spares', date: '2026-12-11', amount: 23680, status: 'Lost', po: '', owner: 'Sales team' },
  { ref: 'DEMO-QT-023', entity: 'lsb', client: 'Example client D', title: 'Industrial filtration elements', date: '2026-11-18', amount: 31280, status: 'Won', po: 'DEMO-PO-012', owner: 'Sales team' },
  { ref: 'DEMO-QT-022', entity: 'lsk', client: 'Example client E', title: 'Mechanical equipment supply', date: '2026-12-08', amount: 63820, status: 'Won', po: 'DEMO-PO-011', owner: 'Sales team' },
  { ref: 'DEMO-QT-021', entity: 'sp', client: 'Example client F', title: 'Process piping components', date: '2026-11-20', amount: 42670, status: 'Lost', po: '', owner: 'Sales team' },
];
const marginSamples = [
  { id: 'SAMPLE-PO-01', entity: 'lsb', client: 'Example client A', month: 'Dec', sales: 87450, cost: 64180, verified: true, supplier: 'SAMPLE-SPO-01' },
  { id: 'SAMPLE-PO-02', entity: 'lsb', client: 'Example client B', month: 'Dec', sales: 52860, cost: 39380, verified: false, supplier: 'SAMPLE-SPO-02' },
  { id: 'SAMPLE-PO-03', entity: 'lsb', client: 'Example client C', month: 'Nov', sales: 31280, cost: null, verified: false, supplier: '' },
  { id: 'SAMPLE-PO-04', entity: 'lsk', client: 'Example client D', month: 'Dec', sales: 63820, cost: 48760, verified: true, supplier: 'SAMPLE-SPO-04' },
  { id: 'SAMPLE-PO-05', entity: 'sp', client: 'Example client E', month: 'Nov', sales: 42670, cost: 44830, verified: false, supplier: 'SAMPLE-SPO-05' },
];
function Glyph({ name, size = 20 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{name === 'chart' ? <><path d="M4 19h16M7 15V9m5 6V4m5 11v-7" /></> : name === 'arrow' ? <><path d="M5 12h14m-5-5 5 5-5 5" /></> : name === 'grid' ? <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></> : name === 'file' ? <><path d="M14 3H6v18h12V7zM14 3v5h4M9 12h6m-6 4h6" /></> : name === 'chevron' ? <path d="m8 10 4 4 4-4" /> : name === 'check' ? <path d="m5 12 4 4L19 6" /> : <><circle cx="12" cy="12" r="8" /><path d="M12 8v5m0 3h.01" /></>}</svg>;
}

export function Overview() {
  const [entity, setEntity] = useState<Entity>('lsb');
  const [month, setMonth] = useState('all');
  const [week, setWeek] = useState('all');
  const selectMonth = (next: string) => { setMonth(next); setWeek('all'); setHover(null); };
  const weekOptions = [{ value: '1', label: 'Week 1 · 1–7' }, { value: '2', label: 'Week 2 · 8–14' }, { value: '3', label: 'Week 3 · 15–21' }, { value: '4', label: 'Week 4 · 22–28' }, { value: '5', label: 'Week 5 · 29–end' }];
  const weekly = week !== 'all';
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { setWeek('all'); }, [month]);
  const [panel, setPanel] = useState<'clients' | 'details' | null>(null);
  const [reportingOpen, setReportingOpen] = useState(false);
  const [marginMode, setMarginMode] = useState<'estimated' | 'verified'>('estimated');
  const [marginDemo, setMarginDemo] = useState(true);
  const [marginSearch, setMarginSearch] = useState('');
  const [marginDetails, setMarginDetails] = useState(false);
  const [expandedPO, setExpandedPO] = useState<string | null>(null);
  const [quotesOpen, setQuotesOpen] = useState(false);
  const [quoteSearch, setQuoteSearch] = useState('');
  const [quoteStatus, setQuoteStatus] = useState('all');
  const [expandedQuote, setExpandedQuote] = useState<string | null>(null);
  const quoteRows = quoteSamples.filter(row =>
    (entity === 'all' || row.entity === entity) &&
    (month === 'all' || new Date(row.date + 'T12:00:00').toLocaleDateString('en-GB', { month: 'short' }) === month) &&
    (!weekly || Math.ceil(Number(row.date.slice(-2)) / 7) === Number(week)) &&
    (quoteStatus === 'all' || row.status === quoteStatus) &&
    `${row.ref} ${row.client} ${row.title} ${row.po}`.toLowerCase().includes(quoteSearch.toLowerCase())
  );
  const marginRows = marginDemo && !weekly ? marginSamples.filter(row =>
    (entity === 'all' || row.entity === entity) && (month === 'all' || row.month === month) &&
    `${row.id} ${row.client} ${row.supplier}`.toLowerCase().includes(marginSearch.toLowerCase())
  ) : [];
  const eligible = marginRows.filter(row => row.cost !== null && (marginMode === 'estimated' || row.verified));
  const marginSales = sum(eligible.map(row => row.sales));
  const marginCost = sum(eligible.map(row => row.cost ?? 0));
  const marginProfit = marginSales - marginCost;
  const hasMargin = eligible.length > 0;
  const data = snapshot[entity];
  const annual = sum(data.value);
  const activeIndex = month === 'all' ? -1 : data.months.indexOf(month);
  const value = activeIndex < 0 ? annual : data.value[activeIndex];
  const won = activeIndex < 0 ? sum(data.won) : data.won[activeIndex];
  const lost = activeIndex < 0 ? sum(data.lost) : data.lost[activeIndex];
  const rate = won + lost ? won / (won + lost) * 100 : 0;
  const best = data.value.indexOf(Math.max(...data.value));
  const inspected = hover ?? (activeIndex >= 0 ? activeIndex : best);
  const max = Math.ceil(Math.max(...data.value) / 1000000) * 1000000 || 1000000;
  const period = activeIndex < 0 ? '2026 overview' : `${month} 2026${weekly ? ` · ${weekOptions.find(option => option.value === week)?.label}` : ''}`;
  const label = entity === 'all' ? 'All entities' : entity.toUpperCase();
  const toggle = (next: typeof panel) => setPanel(panel === next ? null : next);
  return <div className="lo">
    <style>{`
      .lo{--ink:#153e35;--muted:#6c827b;--line:#dce9e3;--paper:#f5f8f5;--card:#fcfdfb;--green:var(--brand-dark);font-family:'DM Sans',sans-serif;background:var(--paper);color:var(--ink);min-height:100dvh;font-size:14px;line-height:1.5}
      .lo *{box-sizing:border-box}.lo button,.lo select,.lo input{font:inherit}.lo button,.lo select{cursor:pointer}.lo button{color:inherit}.lo button:focus-visible,.lo select:focus-visible,.lo a:focus-visible,.lo summary:focus-visible{outline:3px solid #6dc6b0;outline-offset:4px}.lo button{transition:background .18s, color .18s}.lo button:hover{background:#e6f2ec}.lo h1,.lo h2,.lo p{margin:0}.lo h2{font-size:17px;letter-spacing:-.45px}.lo .muted{color:var(--muted)}.lo .eyebrow{font-size:11px;text-transform:uppercase;letter-spacing:1.65px;font-weight:600}
      .lo-rail{position:fixed;inset:0 auto 0 0;width:76px;border-right:1px solid var(--line);background:#edf4ef;display:flex;align-items:center;flex-direction:column;padding:23px 0;gap:26px;z-index:10}.lo-mark{width:35px;height:35px;background:var(--green);color:#f2fcf5;border-radius:11px;display:grid;place-items:center;font-size:25px;font-weight:700;font-style:italic;line-height:1}.lo-rail a{display:grid;place-items:center;width:42px;height:42px;border-radius:11px;color:#78958a;text-decoration:none}.lo-rail a.active{background:#d6e9df;color:var(--green)}.lo-rail .lo-avatar{margin-top:auto;width:33px;height:33px;font-size:11px;border:1px solid #cadfd1;border-radius:50%;display:grid;place-items:center;color:var(--green)}
      .lo-shell{margin-left:76px}.lo-top{height:76px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;padding:0 44px}.lo-wordmark{font-size:24px;font-weight:700;letter-spacing:-1.2px}.lo-wordmark span{font-size:10px;letter-spacing:1.5px;font-weight:500;margin-left:10px;color:var(--muted)}.lo-top-right{display:flex;align-items:center;gap:9px;font-size:11px;color:var(--muted)}.lo-dot{width:6px;height:6px;background:var(--brand-primary);border-radius:50%}.lo-main{max-width:1440px;margin:auto;padding:34px 44px 23px}.lo-heading{display:flex;justify-content:space-between;align-items:center;gap:24px;margin-bottom:27px}.lo-heading h1{font-size:30px;letter-spacing:-1.2px;font-weight:500;line-height:1.25;margin:5px 0 6px}.lo-heading p{font-size:12px;color:var(--muted)}.lo-controls{display:flex;align-items:center;gap:10px}.lo select{border:1px solid #d2e1d8;background:#fcfdfb;border-radius:8px;padding:10px 32px 10px 12px;color:var(--ink);font-size:12px;min-height:41px}.lo-entities{display:flex;border:1px solid #d2e1d8;border-radius:8px;padding:3px;background:#eaf0eb}.lo-entities button{border:0;background:transparent;font-size:11px;padding:8px 13px;border-radius:5px;color:var(--muted);font-weight:600;white-space:nowrap}.lo-entities button.on{background:#fcfdfb;color:var(--green);box-shadow:0 1px 4px #123a2910}
      .lo-score{display:grid;grid-template-columns:1.55fr 1fr 1fr;background:#e6f0e9;border:1px solid #d2e3d7;border-radius:14px;overflow:hidden;margin-bottom:24px}.lo-total{padding:26px 30px;background:var(--green);color:#effaf2;position:relative}.lo-total .eyebrow{color:#aad4bf}.lo-money{font-size:48px;font-weight:500;letter-spacing:-2.3px;line-height:1.25;margin:10px 0 12px;white-space:nowrap}.lo-money small{font-size:19px;letter-spacing:-.4px;color:#a9d7c4;font-weight:400;margin-right:8px}.lo-total-foot{font-size:11px;color:#b6d9c8;display:flex;align-items:center;gap:7px}.lo-stat{padding:28px 30px;display:flex;flex-direction:column;justify-content:center;position:relative}.lo-stat + .lo-stat:before{content:'';position:absolute;left:0;top:30px;bottom:30px;width:1px;background:#ccded1}.lo-stat-title{font-size:12px;display:flex;align-items:center;gap:8px;color:#4e7061}.lo-stat-number{font-size:48px;font-weight:500;letter-spacing:-2px;line-height:1.3;margin:7px 0 8px}.lo-stat-number small{font-size:27px;font-weight:400}.lo-stat-foot{font-size:11px;color:#708377}.lo-rate-track{display:flex;gap:3px;margin-top:4px;height:4px;width:110px}.lo-rate-track span{background:#c7dbce;flex:1;border-radius:2px}.lo-rate-track span.fill{background:var(--green)}
      .lo-chart-card{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}.lo-chart-header{display:flex;align-items:center;justify-content:space-between;padding:25px 28px 12px;gap:15px}.lo-chart-header p{font-size:11px;color:var(--muted);margin-top:3px}.lo-legend{font-size:11px;color:var(--muted);display:flex;align-items:center;gap:7px}.lo-legend i{display:block;width:7px;height:7px;background:var(--brand-dark);border-radius:2px}.lo-chart-body{display:grid;grid-template-columns:minmax(0,1fr) 210px;padding:8px 28px 26px;gap:26px}.lo-chart{position:relative;height:240px;padding-left:45px;padding-bottom:32px;margin-top:17px}.lo-grid{position:absolute;inset:0 0 32px 45px;display:flex;flex-direction:column;justify-content:space-between;pointer-events:none}.lo-grid-line{height:0;border-top:1px solid #e6eee7;position:relative}.lo-grid-line span{position:absolute;right:calc(100% + 10px);top:-8px;font-size:10px;color:#8b9b91;white-space:nowrap}.lo-bars{height:100%;display:flex;align-items:flex-end;gap:12px;position:relative;z-index:1}.lo-bar-slot{flex:1;height:100%;min-width:0;display:flex;align-items:flex-end;position:relative}.lo-bar{width:100%;border:0;border-radius:5px 5px 0 0!important;background:#aacdbb!important;min-height:3px;padding:0;position:relative;transition:opacity .16s!important}.lo-bar.best{background:var(--green)!important}.lo-bar:hover,.lo-bar:focus-visible,.lo-bar.selected{background:var(--brand-primary)!important}.lo-bar-label{position:absolute;top:calc(100% + 12px);left:50%;transform:translateX(-50%);font-size:10px;color:#7b9084;pointer-events:none}.lo-bar.selected .lo-bar-label{color:var(--green);font-weight:700}.lo-tooltip{position:absolute;bottom:calc(100% + 9px);left:50%;transform:translateX(-50%);background:#163e32;color:#edf8f0;padding:8px 11px;border-radius:6px;font-size:10px;white-space:nowrap;pointer-events:none;z-index:5;box-shadow:0 5px 15px #103c3020}.lo-month-card{border-left:1px solid var(--line);padding:21px 0 0 25px;margin-top:14px}.lo-badge{font-size:9px;letter-spacing:.7px;text-transform:uppercase;color:var(--green);background:#e5f1e9;border-radius:4px;padding:4px 7px;display:inline-block;margin-bottom:15px}.lo-month-card h3{font-size:16px;font-weight:500;margin:0 0 6px}.lo-month-value{font-size:28px;letter-spacing:-1px;font-weight:500;white-space:nowrap}.lo-month-value span{font-size:12px;letter-spacing:0;color:var(--muted);margin-right:4px}.lo-month-caption{font-size:10px;color:var(--muted);margin-top:3px}.lo-month-stats{display:flex;gap:22px;margin-top:23px}.lo-month-stats b{font-size:19px;font-weight:500;display:block}.lo-month-stats span{font-size:10px;color:var(--muted)}.lo-chart-note{border-top:1px solid #e5eee7;padding:12px 28px;display:flex;justify-content:space-between;gap:12px;font-size:10px;color:var(--muted);background:#f7faf6}.lo-chart-note strong{color:#406451;font-weight:500}
      .lo-discover{display:grid;grid-template-columns:1fr 1fr;margin-top:20px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}.lo-discover button{background:transparent;border:0;text-align:left;padding:21px 6px;display:flex;align-items:center;gap:13px}.lo-discover button + button{border-left:1px solid var(--line);padding-left:27px}.lo-discover-icon{color:#557f68;width:35px;height:35px;border:1px solid #d8e6da;display:grid;place-items:center;border-radius:9px}.lo-discover button strong{display:block;font-size:12px;font-weight:500}.lo-discover button small{font-size:10px;color:var(--muted)}.lo-discover button>.lo-arr{margin-left:auto;padding-right:16px;display:flex;color:#71917f}.lo-open{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px;margin-top:16px;animation:lo-in .2s ease-out}.lo-open-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:18px}.lo-open-header p{font-size:11px;color:var(--muted);margin-top:3px}.lo-close{border:1px solid var(--line);background:transparent;border-radius:6px;font-size:11px!important;padding:6px 10px}.lo-client{display:grid;grid-template-columns:25px minmax(80px,1fr) minmax(80px,2fr) 110px;align-items:center;gap:13px;padding:10px 0;border-top:1px solid #e9efe9;font-size:12px}.lo-client>span:first-child{color:#8a9d90;font-size:10px}.lo-client-track{height:5px;background:#e9f0e9;border-radius:5px}.lo-client-track i{display:block;height:5px;background:#83b89d;border-radius:5px}.lo-client>b{text-align:right;font-weight:500;font-variant-numeric:tabular-nums}.lo-detail-table{width:100%;border-collapse:collapse;font-size:12px}.lo-detail-table th{text-align:right;color:var(--muted);font-size:10px;font-weight:500;padding:10px 6px;border-bottom:1px solid var(--line)}.lo-detail-table td{text-align:right;padding:9px 6px;border-bottom:1px solid #edf2ec;font-variant-numeric:tabular-nums}.lo-detail-table th:first-child,.lo-detail-table td:first-child{text-align:left}.lo-detail-table tr.picked{background:#e9f4ec}.lo-detail-table button{border:0;background:none;padding:0;color:var(--green);text-decoration:underline;text-underline-offset:3px}.lo-secondary{display:flex;flex-wrap:wrap;gap:22px;border-bottom:1px solid var(--line);padding-bottom:19px;margin-bottom:14px}.lo-secondary p{font-size:10px;color:var(--muted)}.lo-secondary strong{font-size:21px;font-weight:500;display:block}.lo-footer{display:flex;justify-content:space-between;align-items:center;padding-top:19px;color:#869a8d;font-size:10px;gap:15px}.lo-footer button{display:flex;align-items:center;gap:6px;font-size:10px;border:0;background:transparent;padding:4px;color:#64816e}.lo-tools{display:grid;grid-template-columns:1fr 1fr;gap:22px;font-size:12px}.lo-tools h3{font-size:12px;margin:0 0 8px}.lo-tools p{font-size:11px;color:var(--muted);margin:7px 0}.lo-tools input{font-size:10px;max-width:100%;padding:8px 0}.lo-file-note{padding:10px;background:#eaf4ed;border-radius:6px;overflow-wrap:anywhere}.lo-empty{padding:22px;text-align:center;background:#f0f5ef;border-radius:8px}.lo-empty p{color:var(--muted);font-size:12px}.lo-mobile-brand{display:none}@keyframes lo-in{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}
      @media(min-width:1450px){.lo-main{padding-top:45px}.lo-score{margin-bottom:30px}.lo-chart{height:290px}.lo-chart-header{padding-top:30px}.lo-money{font-size:56px}}
      @media(max-width:1100px){.lo-main{padding:28px}.lo-top{padding:0 28px}.lo-heading{align-items:flex-start;flex-direction:column;gap:17px}.lo-money{font-size:38px}.lo-total,.lo-stat{padding:25px 23px}.lo-chart-body{grid-template-columns:minmax(0,1fr) 180px;gap:15px}.lo-bars{gap:9px}.lo-month-card{padding-left:18px}.lo-month-value{font-size:23px}}
      @media(max-width:767px){.lo-rail{display:none}.lo-shell{margin-left:0}.lo-top{height:63px;padding:0 20px}.lo-top-right{font-size:9px}.lo-wordmark{font-size:22px}.lo-wordmark span{font-size:9px;margin-left:6px}.lo-main{padding:25px 18px 20px}.lo-heading{margin-bottom:20px;gap:20px}.lo-heading h1{font-size:28px}.lo-controls{flex-wrap:wrap;width:100%;gap:9px;justify-content:space-between}.lo-entities button{padding:8px 10px;font-size:10px}.lo select{font-size:10px;padding-left:9px;padding-right:20px}.lo-score{grid-template-columns:1fr 1fr;margin-bottom:18px;border-radius:11px}.lo-total{grid-column:1/-1;padding:24px}.lo-money{font-size:45px;margin:8px 0 10px}.lo-stat{padding:20px 24px}.lo-stat-number{font-size:39px;margin:5px 0}.lo-stat-title{font-size:11px}.lo-stat-foot{font-size:10px}.lo-chart-header{padding:21px 18px 9px}.lo-chart-header h2{font-size:16px}.lo-chart-header p{font-size:10px}.lo-legend{font-size:9px}.lo-chart-body{display:flex;flex-direction:column;padding:7px 18px 19px;gap:5px}.lo-chart{height:213px;margin-top:16px;padding-left:29px}.lo-grid{left:29px}.lo-grid-line span{font-size:8px;right:calc(100% + 7px)}.lo-bars{gap:7px}.lo-bar{border-radius:3px 3px 0 0!important}.lo-bar-label{font-size:8px}.lo-tooltip{display:none}.lo-month-card{margin-top:9px;border-left:0;border-top:1px solid var(--line);padding:15px 0 0;display:grid;grid-template-columns:1fr 1fr;gap:0 15px}.lo-badge{grid-column:1/-1;justify-self:start;margin-bottom:10px;font-size:8px}.lo-month-card h3{font-size:13px;margin:0}.lo-month-value{grid-column:1;grid-row:3;font-size:23px}.lo-month-caption{grid-column:1;grid-row:4;font-size:9px}.lo-month-stats{grid-column:2;grid-row:2/5;margin:0;justify-content:flex-end;align-items:center;gap:22px}.lo-month-stats b{font-size:21px}.lo-chart-note{padding:11px 18px;font-size:9px;flex-direction:column;gap:3px}.lo-discover{grid-template-columns:1fr;margin-top:18px}.lo-discover button{padding:17px 0}.lo-discover button+button{border-left:0;border-top:1px solid var(--line);padding-left:0}.lo-footer{font-size:9px;align-items:flex-start}.lo-footer>span{max-width:180px}.lo-open{padding:18px}.lo-client{grid-template-columns:16px 1fr 90px;gap:8px;font-size:11px}.lo-client-track{display:none}.lo-client>b{font-size:10px}.lo-tools{grid-template-columns:1fr}.lo-detail-table{font-size:10px}.lo-detail-table td{padding:9px 3px}.lo-detail-table th{font-size:9px;padding:9px 3px}.lo-secondary strong{font-size:17px}.lo-secondary{gap:17px}.lo-open-header h2{font-size:15px}}
      @media(prefers-reduced-motion:reduce){.lo *{animation:none!important;transition:none!important}}
      .lo-week-filter{display:flex;align-items:center;gap:8px}.lo-week-filter select:disabled{cursor:not-allowed;color:#72847b;background:#edf2ed}.lo-controls{flex-wrap:wrap;justify-content:flex-end}.lo-week-note{display:flex;align-items:center;gap:9px;padding:11px 15px;margin:-10px 0 20px;border:1px solid #d6e6db;border-radius:8px;background:#edf5ef;font-size:12px;color:#527161}.lo-week-empty{font-size:12px;letter-spacing:0;line-height:1.5;max-width:290px;margin-top:15px}.lo-heading{align-items:flex-start}.lo-heading>div:first-child{flex-shrink:0}@media(max-width:767px){.lo-controls{justify-content:flex-start}.lo-week-filter{flex:1}.lo-week-filter select{width:100%}.lo-heading>div:first-child{flex-shrink:1}.lo-week-note{align-items:flex-start;font-size:11px}.lo-heading{gap:14px}.lo-stat-number small.lo-week-unavailable{font-size:25px}}
    `}</style>
    <aside className="lo-rail" aria-label="Workspace navigation">
      <div className="lo-mark" aria-label="Lenog">l</div>
      <a href="#performance" className="active" aria-label="Performance overview"><Glyph name="grid" /></a>
      <a href="#monthly" aria-label="Monthly trend"><Glyph name="chart" /></a>
      <a href="#reporting" aria-label="Reporting tools" onClick={() => setReportingOpen(true)}><Glyph name="file" /></a>
      <div className="lo-avatar" title="Management workspace">LN</div>
    </aside>
    <div className="lo-shell">
      <header className="lo-top"><div className="lo-wordmark">lenog<span>CRM</span></div><div className="lo-top-right"><span className="lo-dot" />Snapshot · 16 Dec 2026</div></header>
      <main className="lo-main" id="performance">
        <div className="lo-heading"><div><h1>Trading Sales Performance</h1></div>
          <div className="lo-controls"><div className="lo-entities" role="group" aria-label="Entity">{(['lsb', 'lsk', 'sp', 'all'] as Entity[]).map(key => <button key={key} aria-pressed={entity === key} className={entity === key ? 'on' : ''} onClick={() => { setEntity(key); selectMonth('all'); }}>{key === 'all' ? 'All' : key.toUpperCase()}</button>)}</div><select aria-label="Reporting month" value={month} onChange={e => selectMonth(e.target.value)}><option value="all">2026 · All months</option>{data.months.map(m => <option value={m} key={m}>{m} 2026</option>)}</select><label className="lo-week-filter"><select aria-label="Reporting week" title={month === 'all' ? 'Select a month to filter by week' : 'Fixed calendar-day ranges within the selected month'} disabled={month === 'all'} value={week} onChange={e => setWeek(e.target.value)}><option value="all">All weeks</option>{weekOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label></div>
        </div>
        {weekly && <div className="lo-week-note" role="status"><Glyph name="info" size={17} /><span><strong>{period}</strong> · Weekly totals aren’t included in this preview’s monthly snapshot. The chart below remains monthly context.</span></div>}
        <section className="lo-score" aria-label={`${label} ${period} key metrics`}>
          <div className="lo-total"><div className="eyebrow">Total trading value</div><div className="lo-money" title={weekly ? 'Weekly data unavailable in preview' : money(value)}>{weekly ? '—' : <><small>RM</small>{value.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</>}</div><div className="lo-total-foot"><Glyph name="check" size={13} />{weekly ? 'Weekly data unavailable in preview' : 'Business won'} <span style={{ opacity: .45 }}> / </span>{label} · {activeIndex < 0 ? 'Jan–Dec 2026' : period}</div></div>
          <div className="lo-stat"><div className="lo-stat-title">Deals won</div><div className="lo-stat-number">{weekly ? '—' : won.toLocaleString()}</div><div className="lo-stat-foot">{weekly ? 'Weekly data unavailable' : `${(won + lost).toLocaleString()} closed quotes`}</div></div>
          <div className="lo-stat"><div className="lo-stat-title">Win rate</div><div className="lo-stat-number">{weekly ? '—' : <>{rate.toFixed(0)}<small>%</small></>}</div><div className="lo-stat-foot">{weekly ? 'Weekly data unavailable' : 'Won ÷ closed quotes'}</div>{!weekly && <div className="lo-rate-track" aria-hidden="true">{Array.from({ length: 20 }, (_, i) => <span key={i} className={i < Math.round(rate / 5) ? 'fill' : ''} />)}</div>}</div>
        </section>
        <section className="lo-chart-card" id="monthly" aria-label="Monthly trading value">
          <div className="lo-chart-header"><div><h2>Monthly trading value</h2><p>{label} · 2026 · RM</p></div><div className="lo-legend"><i />Business won</div></div>
          <div className="lo-chart-body">
            <div className="lo-chart" role="group" aria-label="Monthly trading values. Select a month to filter performance.">
              <div className="lo-grid" aria-hidden="true">{[1, .75, .5, .25, 0].map(tick => <div className="lo-grid-line" key={tick}><span>{tick === 0 ? '0' : `${(max * tick / 1000000).toLocaleString('en', { maximumFractionDigits: 2 })}m`}</span></div>)}</div>
              <div className="lo-bars">{data.months.map((m, i) => <div className="lo-bar-slot" key={m}><button className={`lo-bar ${i === best ? 'best' : ''} ${activeIndex === i ? 'selected' : ''}`} style={{ height: `${data.value[i] / max * 100}%` }} aria-label={`${m}: ${money(data.value[i])}, ${data.won[i]} won, ${data.lost[i]} lost. ${month === m ? 'Clear filter' : 'Select month'}.`} aria-pressed={month === m} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={() => setMonth(month === m ? 'all' : m)}>{hover === i && <span className="lo-tooltip">{m} · {money(data.value[i])}</span>}<span className="lo-bar-label">{m}</span></button></div>)}</div>
            </div>
            <div className="lo-month-card" aria-live="polite"><div className="lo-badge">{inspected === best ? 'Strongest month' : 'Month at a glance'}</div><h3>{data.months[inspected]} 2026</h3><div className="lo-month-value" title={money(data.value[inspected])}><span>RM</span>{compact(data.value[inspected])}</div><div className="lo-month-caption">{annual ? (data.value[inspected] / annual * 100).toFixed(1) : '0.0'}% of annual trading value</div><div className="lo-month-stats"><div><b>{data.won[inspected]}</b><span>deals won</span></div><div><b>{data.won[inspected] + data.lost[inspected] ? (data.won[inspected] / (data.won[inspected] + data.lost[inspected]) * 100).toFixed(1) : '0.0'}<small style={{ fontSize: 12 }}>%</small></b><span>win rate</span></div></div></div>
          </div>
          <div className="lo-chart-note"><span>Select a month to see details.</span><span>December through 16 Dec.</span></div>
        </section>
        <section className="lo-margin" id="po-margin" aria-label="Trading PO margin analysis">
          <div className="lo-margin-heading">
            <div><div className="eyebrow muted">Profitability</div><h2>Trading PO margin analysis</h2><p>{label} · {period} · {marginMode === 'estimated' ? 'Provisional stored amounts' : 'Verified amounts only'}</p></div>
            <div className="lo-margin-mode" role="group" aria-label="Margin reporting basis">
              <button aria-pressed={marginMode === 'estimated'} onClick={() => setMarginMode('estimated')}>Estimated</button>
              <button aria-pressed={marginMode === 'verified'} onClick={() => setMarginMode('verified')}><Glyph name="check" size={13} />Verified</button>
            </div>
          </div>
          <div className="lo-margin-preview"><span><Glyph name="info" size={14} /><strong>{marginDemo ? 'Illustrative layout' : 'No cost data in snapshot'}</strong><span>{marginDemo ? 'Sample PO amounts, not your CRM figures.' : 'Actual margin is not calculated in this preview.'}</span></span><button onClick={() => setMarginDemo(!marginDemo)}>{marginDemo ? 'Hide sample data' : 'Explore sample data'}</button></div>
          <div className="lo-margin-kpis">
            <div><span>Matched Customer PO Value</span><strong>{hasMargin ? money(marginSales) : '—'}</strong><small>{hasMargin ? `${eligible.length} Customer POs included` : 'No matched amounts in preview'}</small></div>
            <div><span>Total Supplier PO Cost</span><strong>{hasMargin ? money(marginCost) : '—'}</strong><small>For the Customer POs included</small></div>
            <div className={marginProfit < 0 ? 'lo-margin-loss' : 'lo-margin-profit'}><span>Gross Profit (RM)</span><strong>{hasMargin ? money(marginProfit) : '—'}</strong><small>{marginMode === 'estimated' ? 'Estimated' : 'Verified'} · Sales less supplier costs{hasMargin && marginProfit < 0 ? ' · Loss' : ''}</small></div>
            <div className="lo-margin-percent"><span>Gross Margin (%)</span><strong>{hasMargin && marginSales ? `${(marginProfit / marginSales * 100).toFixed(1)}%` : '—'}</strong><small>{hasMargin ? `POs Pending Cost Matching: ${marginRows.length - eligible.length}` : weekly ? 'Weekly cost data unavailable' : 'Awaiting cost matching'}{hasMargin && marginMode === 'verified' ? ' · Includes POs awaiting verification' : ''}</small></div>
          </div>
          <div className="lo-margin-bottom"><span><Glyph name="info" size={13} />Only matched Customer PO values and their supplier costs are included.</span><button onClick={() => setMarginDetails(!marginDetails)} aria-expanded={marginDetails} aria-controls="lo-margin-records">{marginDetails ? 'Hide PO breakdown' : 'View PO breakdown'}<Glyph name={marginDetails ? 'chevron' : 'arrow'} size={15} /></button></div>
          {marginDetails && <div id="lo-margin-records" className="lo-margin-records">
            <div className="lo-margin-records-head"><div><h3>Customer PO breakdown</h3><p>Sample records · select a PO to see linked costs.</p></div><input type="search" aria-label="Search margin Customer POs" placeholder="Search PO or customer" value={marginSearch} onChange={e => setMarginSearch(e.target.value)} /></div>
            {marginRows.length ? <div className="lo-margin-table-wrap"><table className="lo-margin-table"><thead><tr><th>Customer / PO</th><th>Sales</th><th>Supplier costs</th><th>Gross profit</th><th>Margin</th><th>Basis</th></tr></thead><tbody>{marginRows.map(row => {
              const included = eligible.includes(row);
              return <tr key={row.id}><td><strong>{row.client}</strong><button aria-expanded={expandedPO === row.id} onClick={() => setExpandedPO(expandedPO === row.id ? null : row.id)}>{row.id}<Glyph name="chevron" size={12} /></button>{expandedPO === row.id && <div className="lo-margin-po-note">{row.cost === null ? 'No linked supplier costs. Excluded until costs are resolved.' : `${row.supplier} · ${money(row.cost)}${!included ? ' · Awaiting verification; excluded from verified totals.' : ' · Included in this view.'}`}</div>}</td><td>{included ? money(row.sales) : <span className="muted">Excluded</span>}</td><td>{row.cost === null ? 'Missing costs' : money(row.cost)}</td><td className={included && row.sales < (row.cost ?? 0) ? 'lo-margin-negative' : ''}>{included ? money(row.sales - (row.cost ?? 0)) : '—'}</td><td>{included ? `${((row.sales - (row.cost ?? 0)) / row.sales * 100).toFixed(1)}%` : '—'}</td><td><span className={`lo-margin-status ${row.cost === null ? 'unresolved' : ''}`}>{row.cost === null ? 'Unresolved' : row.verified ? 'Verified' : 'Estimated'}</span></td></tr>;
            })}</tbody></table></div> : <div className="lo-empty"><Glyph name="file" /><p>{weekly ? 'Weekly margin data is not included in this preview.' : marginDemo ? 'No sample POs match these filters.' : 'Customer PO costs are not included in this snapshot.'}</p><p>Choose another period or explore sample data to review the layout.</p></div>}
          </div>}
        </section>
        <div className="lo-discover">
          <button onClick={() => toggle('clients')} aria-expanded={panel === 'clients'} aria-controls="lo-expanded"><span className="lo-discover-icon"><Glyph name="grid" size={17} /></span><span><strong>Top clients</strong><small>Annual ranking by value</small></span><span className="lo-arr"><Glyph name="arrow" size={18} /></span></button>
          <button onClick={() => toggle('details')} aria-expanded={panel === 'details'} aria-controls="lo-expanded"><span className="lo-discover-icon"><Glyph name="chart" size={18} /></span><span><strong>Monthly breakdown</strong><small>Lost quotes, average deal & monthly details</small></span><span className="lo-arr"><Glyph name="arrow" size={18} /></span></button>
        </div>
        {panel && <section className="lo-open" id="lo-expanded">
          <div className="lo-open-header"><div><h2>{panel === 'clients' ? 'Top clients' : panel === 'details' ? 'Performance details' : 'Data & reporting'}</h2><p>{label} · {panel === 'clients' ? 'Annual 2026 ranking by trading value' : panel === 'details' ? `${month === 'all' ? '2026 overview' : `${month} 2026`} · Full-month totals` : 'Snapshot as at 16 December 2026'}</p></div><button className="lo-close" onClick={() => setPanel(null)}>Close</button></div>
          {panel === 'clients' && <>{month !== 'all' && <p className="muted" style={{ fontSize: 11, marginBottom: 14 }}>Client rankings are available annually, not by month.</p>}{data.clients.map((client, i) => <div className="lo-client" key={client.client}><span>{String(i + 1).padStart(2, '0')}</span><span>{client.client}</span><div className="lo-client-track" title={`${client.pct}% of annual value`}><i style={{ width: `${client.value / data.clients[0].value * 100}%` }} /></div><b>{money(client.value)}</b></div>)}<p className="muted" style={{ fontSize: 10, marginTop: 13 }}>Top {data.clients.length} shown · Client names are anonymised in this snapshot.</p></>}
          {panel === 'details' && <><div className="lo-secondary"><div><p>Quotes lost</p><strong>{lost.toLocaleString()}</strong></div><div><p>Average won deal</p><strong>{won ? money(value / won) : '—'}</strong></div><div><p>Quotes closed</p><strong>{(won + lost).toLocaleString()}</strong></div></div><table className="lo-detail-table"><thead><tr><th>2026</th><th>Trading value</th><th>Won</th><th>Lost</th><th>Win rate</th></tr></thead><tbody>{data.months.map((m, i) => <tr key={m} className={m === month ? 'picked' : ''}><td><button onClick={() => setMonth(month === m ? 'all' : m)}>{m}{m === 'Dec' ? '*' : ''}</button></td><td>{money(data.value[i])}</td><td>{data.won[i]}</td><td>{data.lost[i]}</td><td>{data.won[i] + data.lost[i] ? (data.won[i] / (data.won[i] + data.lost[i]) * 100).toFixed(1) : '0.0'}%</td></tr>)}</tbody></table><p className="muted" style={{ fontSize: 10, marginTop: 12 }}>* December includes the snapshot through 16 December only.</p></>}
        </section>}
        <section className="lo-quotes" aria-labelledby="lo-quotes-title">
          <button type="button" className="lo-quotes-toggle" aria-expanded={quotesOpen} aria-controls="lo-quotes-content" onClick={() => setQuotesOpen(!quotesOpen)}>
            <span className="lo-quotes-heading"><span className="lo-discover-icon"><Glyph name="file" size={18} /></span><span><span id="lo-quotes-title">Trading quotes</span><small>Quotation register · {label}</small></span></span>
            <span className="lo-quotes-action">{quotesOpen ? 'Hide table' : 'View table'}<span className={quotesOpen ? 'lo-quotes-chevron open' : 'lo-quotes-chevron'}><Glyph name="chevron" size={18} /></span></span>
          </button>
          <div id="lo-quotes-content" hidden={!quotesOpen}>
            <div className="lo-quotes-note"><Glyph name="info" size={14} />Illustrative quotes only. Individual quotations are not included in the sales snapshot; these rows do not contribute to the dashboard totals.</div>
            <div className="lo-quotes-tools">
              <label><span>Search quotes</span><input type="search" placeholder="Quote, customer, title or PO" value={quoteSearch} onChange={e => setQuoteSearch(e.target.value)} /></label>
              <label><span>Status</span><select value={quoteStatus} onChange={e => setQuoteStatus(e.target.value)}><option value="all">All statuses</option><option value="Won">Won</option><option value="Lost">Lost</option></select></label>
              <span className="lo-quotes-count" role="status">{quoteRows.length} sample {quoteRows.length === 1 ? 'quote' : 'quotes'} · {month === 'all' ? 'All months' : month + ' 2026'}{weekly ? ` · Week ${week}` : ''}</span>
            </div>
            {quoteRows.length ? <div className="lo-quotes-scroll" role="region" aria-label="Trading quotes table" tabIndex={0}><table className="lo-quotes-table"><thead><tr><th>Quote / description</th><th>Customer</th><th>Entity</th><th>Reporting date</th><th>Quotation value</th><th>Status</th><th><span className="lo-quotes-sr">Details</span></th></tr></thead><tbody>{quoteRows.map(row => <QuoteRow key={row.ref} row={row} expanded={expandedQuote === row.ref} toggle={() => setExpandedQuote(expandedQuote === row.ref ? null : row.ref)} />)}</tbody></table></div> : <div className="lo-quotes-empty"><Glyph name="file" size={25} /><h3>No sample quotes match</h3><p>Try another entity or reporting period, or clear the table filters.</p><button type="button" onClick={() => { setQuoteSearch(''); setQuoteStatus('all'); }}>Clear table filters</button></div>}
            <div className="lo-quotes-bottom">Sample records · Reporting date uses Customer PO Date for wins and Created Date for losses.</div>
          </div>
        </section>
        <section className="lo-imports" id="reporting" aria-labelledby="lo-imports-title">
          <button className="lo-quotes-toggle" aria-expanded={reportingOpen} aria-controls="lo-imports-content" onClick={() => setReportingOpen(!reportingOpen)}>
            <span className="lo-quotes-heading"><span className="lo-discover-icon"><Glyph name="file" size={18} /></span><span><span id="lo-imports-title">Data Upload & Reconciliation</span><small>Excel imports, comparisons and templates</small></span></span>
            <span className="lo-quotes-action">{reportingOpen ? 'Hide tools' : 'Show tools'}<span className={reportingOpen ? 'lo-quotes-chevron open' : 'lo-quotes-chevron'}><Glyph name="chevron" size={18} /></span></span>
          </button>
          <div id="lo-imports-content" hidden={!reportingOpen}>
            <div className="lo-imports-notice"><Glyph name="info" size={15} /><span>Design preview only. File selection works locally; imports, comparisons and official templates require the live CRM connection.</span></div>
            <UploadTool title="Upload RFx Sales Submitted" description="Update submitted quotations." mode="import" />
            <UploadTool title="Upload RFQ Awarded" description="Update awarded quotations." mode="import" />
            <UploadTool title="Excel Awarded Reconciliation" description="Compare a workbook against CRM records. Read-only; does not import or save records." mode="compare" />
          </div>
        </section>
        <footer className="lo-footer"><span>Values in MYR · Won business only · As at 16 Dec 2026</span><span>Lenog CRM · Performance</span></footer>
      </main>
    </div>
  </div>;
}

function UploadTool({ title, description, mode }: { title: string; description: string; mode: 'import' | 'compare' }) {
  const [selected, setSelected] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [uploadEntity, setUploadEntity] = useState('lsb');
  const [inputVersion, setInputVersion] = useState(0);
  const clear = () => { setSelected(null); setError(''); setInputVersion(v => v + 1); };
  return <div className="lo-upload-tool">
    <div className="lo-upload-title"><div><h3>{title}</h3><p>{description}</p></div><span className="lo-upload-badge">{mode === 'import' ? 'Import' : 'Read-only comparison'}</span></div>
    <div className="lo-upload-options">
      <label>Workbook entity<select value={uploadEntity} onChange={e => setUploadEntity(e.target.value)}><option value="lsb">LSB</option><option value="lsk">LSK</option><option value="sp">SP</option></select></label>
      {mode === 'import' && <button disabled title="Official Excel templates are not connected in the design preview">Download template · Live CRM only</button>}
    </div>
    <label className={`lo-upload-drop${error ? ' has-error' : ''}`}><Glyph name="file" size={24} /><strong>{selected ? selected.name : 'Choose an Excel workbook'}</strong><span>{selected ? `${(selected.size / 1024).toFixed(1)} KB · Selected locally, not uploaded` : '.xlsx or .xls · Select a file to preview this control'}</span><input key={inputVersion} aria-label={`${title} workbook`} type="file" accept=".xlsx,.xls" onChange={e => { const next = e.target.files?.[0]; if (!next) return; if (!/\.(xlsx|xls)$/i.test(next.name)) { setSelected(null); setError('Choose an .xlsx or .xls workbook.'); return; } setSelected(next); setError(''); }} /></label>
    {error && <p className="lo-upload-error" role="alert">{error} Choose another file to retry.</p>}
    <div className="lo-upload-actions"><span role="status">{selected ? 'Selected only. No records changed.' : 'No workbook selected.'}</span>{(selected || error) && <button onClick={clear}>Clear selection</button>}<button disabled title="Requires the live CRM; no workbook data is processed in this preview">{mode === 'import' ? 'Import workbook' : 'Compare workbook'} · Live CRM only</button></div>
  </div>;
}

function QuoteRow({ row, expanded, toggle }: { row: typeof quoteSamples[number]; expanded: boolean; toggle: () => void }) {
  const detailId = 'detail-' + row.ref;
  return <><tr>
    <td><button type="button" className="lo-quote-ref" onClick={toggle} aria-expanded={expanded} aria-controls={detailId}>{row.ref}</button><small>{row.title}</small></td>
    <td>{row.client}</td><td><span className="lo-quote-entity">{row.entity.toUpperCase()}</span></td>
    <td>{new Date(row.date + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
    <td className="lo-quote-amount">{money(row.amount)}</td><td><span className={'lo-quote-status ' + row.status.toLowerCase()}>{row.status}</span></td>
    <td><button type="button" className="lo-quote-expand" aria-label={`${expanded ? 'Hide' : 'Show'} ${row.ref} details`} onClick={toggle} aria-expanded={expanded} aria-controls={detailId}><span className={expanded ? 'lo-quotes-chevron open' : 'lo-quotes-chevron'}><Glyph name="chevron" size={16} /></span></button></td>
  </tr><tr id={detailId} hidden={!expanded} className="lo-quote-details"><td colSpan={7}><dl><div><dt>Customer PO</dt><dd>{row.po || '—'}</dd></div><div><dt>Owner</dt><dd>{row.owner}</dd></div><div><dt>Reporting date basis</dt><dd>{row.status === 'Won' ? 'Customer PO Date' : 'Created Date'}</dd></div><div><dt>Source</dt><dd>Illustrative preview record</dd></div></dl></td></tr></>;
}
