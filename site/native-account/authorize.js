import {accountAuthenticate, accountRecoveryChallenge, accountPasskeyProof, accountBase64, accountUnbase64, friendlyAccountError} from "./client.js";

const encoder = new TextEncoder();
const hostname = "backchnnl.app";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function readTransaction(fragment, now = Date.now()) {
    if (!/^[A-Za-z0-9_-]{1,4096}$/.test(fragment)) throw new Error("invalid-credential");
    const {state, publicKey, request} = JSON.parse(new TextDecoder().decode(accountUnbase64(fragment)));
    if (!uuid.test(state) || !/^[A-Za-z0-9_-]{87}$/.test(publicKey) || !request ||
        !uuid.test(request.ceremony) || !/^[A-Za-z0-9_-]{22,128}$/.test(request.challenge) ||
        !["login", "register", "recover", "email", "delete", "revoke"].includes(request.mode)) throw new Error("invalid-credential");
    if (!Number.isSafeInteger(request.expires) || request.expires <= now || request.expires > now + 310_000) throw new Error("expired-ceremony");
    const create = request.mode === "register";
    const options = {challenge: request.challenge};
    if (create) {
        if (!/^[A-Za-z0-9_-]{48}$/.test(request.user)) throw new Error("invalid-credential");
        const user = new TextDecoder().decode(accountUnbase64(request.user));
        if (!uuid.test(user)) throw new Error("invalid-credential");
        Object.assign(options, {
            rp: {id: hostname, name: "Backchannel"},
            user: {id: request.user, name: "Backchannel " + user.slice(0, 8), displayName: "Backchannel account"},
            authenticatorSelection: {residentKey: "required", userVerification: "required"},
            pubKeyCredParams: [-7, -257].map(alg => ({type: "public-key", alg})),
            attestation: "none",
        });
    } else {
        Object.assign(options, {rpId: hostname, userVerification: "required"});
    }
    const prepared = {ceremony: request.ceremony.toLowerCase(), expiresAt: request.expires, options, keyProofVersion: request.version};
    const accent = /^#[a-f0-9]{6}$/i.test(request.accent) ? request.accent : null;
    const dark = typeof request.dark === "boolean" ? request.dark : null;
    return {state, publicKey, mode: request.mode, prepared, fragment, accent, dark};
}

export async function callbackURL(transaction, result) {
    const {state, fragment, publicKey} = transaction;
    if (Date.now() >= transaction.prepared.expiresAt) throw new Error("expired-ceremony");
    const ecdh = {name: "ECDH", namedCurve: "P-256"};
    const peer = await crypto.subtle.importKey("raw", accountUnbase64(publicKey), ecdh, false, []);
    const pair = await crypto.subtle.generateKey(ecdh, false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({name: "ECDH", public: peer}, pair.privateKey, 256);
    const material = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({
        name: "HKDF", hash: "SHA-256", salt: encoder.encode(state), info: encoder.encode("Backchannel native account v1"),
    }, material, {name: "AES-GCM", length: 256}, false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
        {name: "AES-GCM", iv, additionalData: encoder.encode(fragment)}, key, encoder.encode(JSON.stringify(result))
    ));
    const combined = new Uint8Array(iv.length + ciphertext.length);
    combined.set(iv);
    combined.set(ciphertext, iv.length);
    const sender = accountBase64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
    return "com.triglavis.backchannel.auth." + state + "://complete/#" + [state, sender, accountBase64(combined)].join(".");
}

async function mount() {
    const message = document.getElementById("message");
    const form = document.querySelector("form");
    const button = form.querySelector("button");
    const keyInput = form.querySelector("input");
    if (window !== window.top || location.origin !== "https://backchnnl.app" ||
        location.pathname !== "/native-account/" || location.search) return;
    const fragment = location.hash.slice(1);
    history.replaceState(null, "", location.pathname);
    let transaction;
    try {
        transaction = readTransaction(fragment);
    } catch {
        message.textContent = "Open Settings → Account in the Backchannel app to start a fresh passkey request.";
        return;
    }

    const {mode, prepared, accent, dark} = transaction;
    if (accent) document.documentElement.style.setProperty("--accent", accent);
    if (dark !== null) document.documentElement.style.colorScheme = dark ? "dark" : "light";
    let replacement;
    const intro = {
        login: "Use your passkey to let the app that opened this window sign in and sync your private Backchannel library.",
        register: "Create a passkey for the Backchannel account you started in the app, then confirm it to enable encrypted sync.",
        recover: "Enter your saved recovery key to replace your passkey and reconnect the Backchannel app. This signs out your other devices.",
        email: "Use your passkey to approve changing your Backchannel account’s email address.",
        delete: "Use your passkey to approve deleting your Backchannel account and its synced data.",
        revoke: "Use your passkey to approve signing out the sessions you selected in the Backchannel app.",
    };
    message.textContent = intro[mode];
    button.textContent = {login: "Sign in with passkey", register: "Create passkey", recover: "Replace passkey", email: "Confirm email update", delete: "Confirm account deletion", revoke: "Confirm sign-out"}[mode];
    document.getElementById("recovery").hidden = mode !== "recover";
    keyInput.required = mode === "recover";
    form.hidden = false;
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!event.isTrusted || button.disabled) return;
        button.disabled = true;
        let result;
        try {
            if (Date.now() >= prepared.expiresAt) throw new Error("expired-ceremony");
            if (["email", "delete", "revoke"].includes(mode)) {
                const {body} = await accountPasskeyProof(prepared, false);
                result = {body};
            } else {
                const recoveryKey = keyInput.value.trim();
                if (mode === "recover" && !replacement) {
                    replacement = await accountRecoveryChallenge(prepared, recoveryKey);
                    keyInput.readOnly = true;
                }
                result = await accountAuthenticate(mode, {recoveryKey}, replacement ?? prepared);
            }
        } catch (error) {
            if (error.message === "incorrect-recovery-key" && Date.now() < prepared.expiresAt) {
                message.textContent = friendlyAccountError(error);
                button.disabled = false;
                keyInput.focus();
                return;
            }
            if (error.message === "passkey-cancelled" && Date.now() < prepared.expiresAt) {
                const confirm = (replacement ?? prepared).attestation;
                message.textContent = confirm ? "Confirm your new passkey to finish setup." : "Passkey confirmation was cancelled. Try again or close this window.";
                button.textContent = confirm ? "Confirm passkey" : "Try again";
                button.disabled = false;
                return;
            }
            result = {error: error.message, status: error.status};
        }
        keyInput.value = "";
        try {
            location.replace(await callbackURL(transaction, result));
        } catch (error) {
            message.textContent = friendlyAccountError(error, "Return to Backchannel and start the passkey request again.");
            form.hidden = true;
        }
    });
}

if (typeof document !== "undefined") mount();
