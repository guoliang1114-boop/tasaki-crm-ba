const { money, pointsLabel } = require('./presentation');

function growthSummary(info = {}) {
  const basis = { year: '近 365 天有效消费', lifetime: '累计有效消费' }[info.basis];
  let progress = '暂无生效的升阶规则';
  if (info.highest) progress = '已达到最高等级';
  else if (info.target) progress = Number(info.gap) > 0
    ? '距 ' + info.target + ' 还差 ' + money(info.gap)
    : '已达到 ' + info.target + ' 消费门槛';
  return {
    ...info, progress, balanceLabel: pointsLabel(info.balance),
    gapLabel: !info.highest && info.target && Number(info.gap) > 0 ? money(info.gap) : '',
    basisLabel: basis || '', spendLabel: money(info.spend),
    consumption: basis ? basis + ' · ' + money(info.spend) : '',
  };
}

module.exports = { growthSummary };
