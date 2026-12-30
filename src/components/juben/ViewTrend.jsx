import Icon from './Icon.jsx';

const format = new Intl.NumberFormat('zh-CN');
const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });

export default function ViewTrend({ label, daily }) {
  const week = daily.reduce((sum, { count }) => sum + count, 0);
  const peak = Math.max(1, ...daily.map(({ count }) => count));
  const points = daily.map(({ day, count }, index) => ({
    day, count, x: 25 + index * 50, y: 78 - count / peak * 52,
  }));
  const line = points.map(({ x, y }) => x + ',' + y).join(' ');
  const description = daily.map(({ day, count }) => day.slice(5).replace('-', '/') + ' ' + count + ' 次').join('，');
  return <details className="jb-trend toy-views">
    <summary>
      <Icon type="chart" size={16}/>{label}<Icon type="down" size={14}/>
    </summary>
    <div className="jb-trend-totals">
      <span>今日 <b>{format.format(daily.at(-1).count)}</b></span>
      <span>近 7 天 <b>{format.format(week)}</b></span>
      <small>UTC</small>
    </div>
    <svg className="jb-plot" viewBox="0 0 350 106" role="img" aria-label={'近七天浏览量折线图，' + description}>
      <path d="M25 26H325 M25 52H325 M25 78H325" stroke="var(--border)" strokeDasharray="3 4"/>
      <polyline points={line} fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round"/>
      {points.map(({ day, count, x, y }) => <g key={day}>
        <title>{day} · {format.format(count)} 次浏览</title>
        <circle cx={x} cy={y} r="3" stroke="var(--ink)" strokeWidth="1.6"/>
        <text x={x} y={y - 10}>{compact.format(count)}</text>
        <text x={x} y="100">{day.slice(5).replace('-', '/')}</text>
      </g>)}
    </svg>
  </details>;
}
