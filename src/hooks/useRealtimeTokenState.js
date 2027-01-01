import { useEffect, useState } from 'react';
import { ref, onValue } from 'firebase/database';
import { db } from '../config/firebase';
import { extractTokenBalance, resolveUid } from '../utils/tokenEngine';

export function useRealtimeTokenState(
  userProfile,
  ownerIdentity,
  paymentSettingsProp = null,
  remoteRulesProp = null
) {
  const uid = resolveUid(userProfile, ownerIdentity);

  const [liveBalance, setLiveBalance] = useState(() => extractTokenBalance(userProfile));
  const [dbUser, setDbUser] = useState(null);
  const [paymentSettings, setPaymentSettings] = useState(paymentSettingsProp || {});
  const [remoteRules, setRemoteRules] = useState(remoteRulesProp || {});

  useEffect(() => {
    setLiveBalance(extractTokenBalance(userProfile));
  }, [userProfile?.tokens, userProfile?.token]);

  useEffect(() => {
    if (!uid) {
      setDbUser(null);
      return;
    }
    const userRef = ref(db, `users/${uid}`);
    return onValue(userRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val() || {};
        setDbUser(val);
        setLiveBalance(extractTokenBalance(val));
      }
    });
  }, [uid]);

  useEffect(() => {
    if (paymentSettingsProp && Object.keys(paymentSettingsProp).length > 0) {
      setPaymentSettings(paymentSettingsProp);
      return;
    }
    const payRef = ref(db, 'settings/payment');
    return onValue(payRef, (snap) => {
      setPaymentSettings(snap.exists() ? snap.val() || {} : {});
    });
  }, [paymentSettingsProp]);

  useEffect(() => {
    if (remoteRulesProp && Object.keys(remoteRulesProp).length > 0) {
      setRemoteRules(remoteRulesProp);
      return;
    }
    const rulesRef = ref(db, 'settings/menuTokenRules');
    return onValue(rulesRef, (snap) => {
      setRemoteRules(snap.exists() ? snap.val() || {} : {});
    });
  }, [remoteRulesProp]);

  return {
    uid,
    balance: liveBalance,
    dbUser,
    paymentSettings,
    remoteRules
  };
}

export { useRealtimeTokenState as useRealtimeToken };