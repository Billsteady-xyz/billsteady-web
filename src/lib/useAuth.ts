import { useCallback, useEffect, useRef, useState } from "react";
import { setSessionRejectedHandler } from "./api";
import { errorText } from "./errorText";
import { useSessionState } from "./store";
import { useStellarWallet } from "./wallet";

/**
 * Composes wallet connection + the SEP-10 sign-in flow. @stellar/stellar-sdk
 * (and everything in ./sep10.ts/./stellar.ts that imports it) is loaded via
 * dynamic import inside signIn, not at module top-level - same reasoning as
 * wallet.ts's lazy kit load: this hook runs on every App mount (even before
 * the user has connected anything), and eagerly importing the full SDK here
 * was most of this app's ~180KB gzip main-chunk weight.
 */
interface ReadyChallenge {
  address: string;
  transaction: string;
}

export function useAuth() {
  const wallet = useStellarWallet();
  const [session, setSession] = useSessionState();
  const [signInError, setSignInError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Set when a popup wallet needs its own tap to approve the sign-in.
  const [awaitingApproval, setAwaitingApproval] = useState<ReadyChallenge | null>(null);
  const busy = useRef(false);

  const currentToken = session.sep10Token;
  useEffect(() => {
    setSessionRejectedHandler((rejected) => {
      // A slow response to an older session must not end the current one.
      if (rejected !== currentToken) return;
      setSession({ address: null, sep10Token: null });
      setNotice("You were signed out to keep your account safe. Connect again to continue.");
    });
    return () => setSessionRejectedHandler(null);
  }, [currentToken, setSession]);

  const { connect, disconnect, sign } = wallet;

  const finishSignIn = useCallback(
    async ({ address, transaction }: ReadyChallenge) => {
      const signedXdr = await sign(transaction, address);
      const { submitSignedChallenge } = await import("./sep10");
      const token = await submitSignedChallenge(signedXdr);
      setAwaitingApproval(null);
      setNotice(null);
      setSession({ address, sep10Token: token });
    },
    [sign, setSession],
  );

  /** Runs one sign-in step at a time and turns any failure into a visible
   * message. Every step can fail (wallet, challenge validation, signing,
   * token exchange); an unhandled one would leave the user stuck. */
  const run = useCallback(async (step: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setSigningIn(true);
    setSignInError(null);
    try {
      await step();
    } catch (err) {
      setSignInError(errorText(err, "Could not sign you in. Please try again."));
    } finally {
      busy.current = false;
      setSigningIn(false);
    }
  }, []);

  const signIn = useCallback(
    () =>
      run(async () => {
        setAwaitingApproval(null);
        const { address, needsTapToSign } = await connect();

        const { requestChallenge, validateChallenge } = await import("./sep10");
        const { stellarConfig } = await import("./stellar");

        const { transaction, network_passphrase } = await requestChallenge(address);
        validateChallenge(transaction, address, network_passphrase ?? stellarConfig.networkPassphrase);

        const challenge = { address, transaction };
        if (needsTapToSign) {
          setAwaitingApproval(challenge);
          return;
        }
        await finishSignIn(challenge);
      }),
    [run, connect, finishSignIn],
  );

  const approveSignIn = useCallback(
    () => run(async () => {
      if (awaitingApproval) await finishSignIn(awaitingApproval);
    }),
    [run, awaitingApproval, finishSignIn],
  );

  const cancelSignIn = useCallback(() => {
    setAwaitingApproval(null);
    setSignInError(null);
  }, []);

  const signOut = useCallback(async () => {
    // End our session first: it must work even if the wallet code can't load.
    setSession({ address: null, sep10Token: null });
    await disconnect().catch(() => {});
  }, [disconnect, setSession]);

  return {
    address: session.address,
    token: session.sep10Token,
    connecting: signingIn,
    awaitingApproval: awaitingApproval !== null,
    notice,
    error: signInError ?? wallet.error,
    signIn,
    approveSignIn,
    cancelSignIn,
    signOut,
    /** Signs an arbitrary transaction XDR with the connected wallet - used by the pay flow, not just sign-in. */
    signTransaction: sign,
    isAuthenticated: Boolean(session.address && session.sep10Token),
  };
}
