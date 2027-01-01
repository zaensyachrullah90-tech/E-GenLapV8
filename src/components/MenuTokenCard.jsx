import React from 'react';
import { calculateDynamicMenuCost, isSuperAdmin } from '../utils/tokenEngine';
import { useRealtimeTokenState } from '../hooks/useRealtimeTokenState';

export default function MenuTokenCard({
  menuKey,
  label,
  userProfile,
  ownerIdentity,
  paymentSettings: paymentProp,
  remoteRules: rulesProp,
  estimatedUnits = 1,
  onBuyToken
}) {
  const { balance, dbUser, paymentSettings, remoteRules } = useRealtimeTokenState(
    userProfile,
    ownerIdentity,
    paymentProp,
    rulesProp
  );

  const adminFlag = isSuperAdmin(userProfile, ownerIdentity, dbUser);
  const calc = calculateDynamicMenuCost(menuKey, paymentSettings, remoteRules, estimatedUnits);
  const estimatedCost = adminFlag ? 0 : calc.cost;
  const isEnough = adminFlag || balance >= estimatedCost;

  return (
    <div className="mb-4 p-3.5 rounded-2xl bg-slate-900/80 border border-sky-500/30 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div className="h-10 w-10 rounded-xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center shrink-0">
          <i className="fa-solid fa-coins text-amber-400 text-base" />
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-black uppercase tracking-wider text-sky-300 truncate">
            {label || calc.label || menuKey} — Status Token Realtime
          </div>
          <div className="text-xs text-slate-200 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
            <span>
              Sisa Saldo:{' '}
              <b className={isEnough ? 'text-emerald-300' : 'text-rose-400'}>
                {adminFlag ? 'Unlimited (Admin)' : `${balance} Token`}
              </b>
            </span>
            <span className="text-slate-600">•</span>
            <span className="text-amber-300 font-bold">
              Tarif:{' '}
              {!calc.enabled
                ? 'Nonaktif'
                : calc.cost === 0
                  ? 'Gratis'
                  : calc.mode === 'per_n_files'
                    ? `${calc.unitSize > 1 ? `1 Tkn / ${calc.unitSize} Item` : `${calc.cost} Tkn / Item`}`
                    : `${calc.cost} Tkn / Proses`}
            </span>
            {!adminFlag && calc.enabled && estimatedCost > 0 && (
              <>
                <span className="text-slate-600">•</span>
                <span className="text-slate-300">
                  Estimasi: <b className="text-rose-300">{estimatedCost} Tkn</b>
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {!adminFlag && (
        <div className="flex items-center gap-2 shrink-0">
          {!calc.enabled && (
            <span className="px-2.5 py-1 rounded-lg bg-slate-700/60 border border-slate-500/40 text-slate-300 text-[10px] font-black uppercase">
              Menu Nonaktif
            </span>
          )}
          {calc.enabled && !isEnough && (
            <span className="px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[10px] font-black uppercase">
              Token Kurang
            </span>
          )}
          {onBuyToken && (
            <button
              type="button"
              onClick={onBuyToken}
              className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-[10px] font-black uppercase tracking-wider transition-all"
            >
              <i className="fa-solid fa-plus mr-1" /> Isi Token
            </button>
          )}
        </div>
      )}
    </div>
  );
}