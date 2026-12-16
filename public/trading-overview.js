// Presentation only: the trading register model owns all date and award rules.
function syncSalesControls(entity, month, week) {
  document.querySelectorAll('#t-overlay [data-te]').forEach(button => {
    button.classList.toggle('active',button.dataset.te===entity);
    button.setAttribute('aria-pressed', String(button.dataset.te === entity));
  });
  const months = document.getElementById('sales-month');
  const weeks = document.getElementById('sales-week');
  if (!months.options.length) {
    months.add(new Option('All months', 'all'));
    TradingPerformance.monthOrder.forEach(m => months.add(new Option(m,m)));
    ['all', ...Object.keys(TRADING_WEEK_RANGES)].forEach(w => weeks.add(new Option(tradingWeekLabel(w),w)));
  }
  months.value = month;
  weeks.value = week;
  weeks.disabled = month === 'all';
  weeks.title = weeks.disabled ? 'Choose a month first' : 'Fixed days within the month';
}

function salesMoney(amount) {
  return 'RM ' + amount.toLocaleString('en-MY', {minimumFractionDigits:2, maximumFractionDigits:2});
}

function renderSalesSummary(tot, hasValue, average, period) {
  const metric = (label, value, note) => `<div><span>${label}</span><strong class="t-kv">${value}</strong><small>${note}</small></div>`;
  document.getElementById('t-kpis').innerHTML =
    metric('Total trading value', hasValue ? salesMoney(tot.value*1e6) : '—', escT(period)) +
    metric('Deals won', tot.won.toLocaleString(), (tot.won+tot.lost).toLocaleString()+' closed quotes') +
    metric('Win rate', tot.winrate+'%', 'Won ÷ closed quotes');
  document.getElementById('sales-secondary').textContent = `Deals lost: ${tot.lost.toLocaleString()} · Average won deal: ${hasValue ? salesMoney(average) : '—'}`;
}

function renderSalesTrend(entity,year,month) {
  // Keep the full year for context even when the cards show one week.
  const data = computeMonthly(TradingPerformance.filterTradingRecords(TDEALS,{entity,year}));
  const labels = TradingPerformance.monthOrder;
  const series = labels.map(label => {
    const i = data.months.indexOf(label);
    return {label, value:data.won[i] ? data.value[i]*1e6 : null, won:data.won[i]||0, lost:data.lost[i]||0};
  });
  const best = series.filter(m=>m.value!==null).sort((a,b)=>b.value-a.value)[0];
  const active = series.find(m=>m.label===month) || best;
  const caption = document.getElementById('sales-year');
  caption.textContent = `${entity==='all'?'All entities':entity.toUpperCase()} · ${year==='all'?'All years':year} · Full months (RM)`;
  const highlight = document.getElementById('sales-highlight');
  function inspect(item) {
    if (!item) {highlight.textContent = 'No dated awards in this period';return;}
    const count = item.won+item.lost;
    highlight.innerHTML = `<span>${item===best?'Strongest month':'Full month'}</span><h3>${item.label}</h3><strong>${item.value===null?'No awards':salesMoney(item.value)}</strong><p>${item.won} won · ${count ? (100*item.won/count).toFixed(1)+'% win rate' : 'No closed quotes'}</p>`;
  }
  inspect(active);
  const choose = item=>setTradingMonth(item.label===month?'all':item.label);
  const buttons = document.getElementById('sales-months');
  buttons.replaceChildren(...series.map(item=>{
    const button=document.createElement('button');
    button.type='button';button.textContent=item.label;
    button.className='t-mfp';button.dataset.tm=item.label;
    button.setAttribute('aria-pressed',String(item.label===month));
    button.setAttribute('aria-label',item.label+': '+(item.value===null?'No awards':salesMoney(item.value)));
    button.onfocus=button.onmouseenter=()=>inspect(item);
    button.onblur=button.onmouseleave=()=>inspect(active);
    button.onclick=()=>choose(item);
    return button;
  }));
  const canvas=document.getElementById('t-chart-value');
  canvas.setAttribute('aria-label','Monthly trading value · '+caption.textContent);
  canvas.onmouseleave=()=>inspect(active);
  if(!window.Chart){caption.textContent+=' · Chart unavailable';return;}
  tradingValChart=new Chart(canvas,{type:'bar',data:{labels,datasets:[{
    data:series.map(m=>m.value),backgroundColor:series.map(m=>m===active?'#03715a':'#a8c9b9'),borderRadius:5
  }]},options:{responsive:true,maintainAspectRatio:false,animation:false,
    interaction:{mode:'index',intersect:false},
    onClick:(_,items)=>{if(items.length)choose(series[items[0].index]);},
    onHover:(_,items)=>inspect(items.length?series[items[0].index]:active),
    plugins:{legend:{display:false},tooltip:{enabled:false}},
    scales:{x:{display:false},y:{beginAtZero:true,grid:{color:'#e5ede8'},ticks:{maxTicksLimit:5,callback:v=>Number(v).toLocaleString('en',{notation:'compact'})}}}
  }});
  buttons.style.paddingLeft = tradingValChart.chartArea.left+'px';
}

function syncQuoteStatus(deals) {
  const control=document.getElementById('sales-status');
  const selected=tradingQuoteFilters.get('status');
  const statuses=new Set([...deals.map(d=>tradingQuoteValue(d,'status')), ...(selected||[])]);
  control.replaceChildren(new Option('All statuses',''),...[...statuses].filter(Boolean).map(s=>new Option(s,s)));
  if(selected){
    if(selected.size===1 && [...selected][0])control.value=[...selected][0];
    else control.add(new Option('Custom filter','custom',true,true));
  }
}
function changeQuoteStatus(status) {
  if(status==='custom')return;
  if(status)tradingQuoteFilters.set('status',new Set([status]));
  else tradingQuoteFilters.delete('status');
  renderTradingQuotes(tradingQuoteDeals);
}

function selectSalesMargin(button) {
  const view=document.getElementById('po-margin-view');
  view.value=button.dataset.marginView;
  view.dispatchEvent(new Event('change',{bubbles:true}));
}
