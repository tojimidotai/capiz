export function x(ctx) { const { t, common: c } = ctx; return [t('definitelyNotAKey'), c('alsoNotAKey'), t(`nope_${ctx.x}`), t('startReadyNow')]; }
