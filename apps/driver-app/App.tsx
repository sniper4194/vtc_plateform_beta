import { StatusBar } from "expo-status-bar";
import * as Location from "expo-location";
import { useEffect, useState } from "react";
import { ActivityIndicator, AppState, Modal, Platform, Pressable, SafeAreaView, ScrollView, StatusBar as NativeStatusBar, Switch, Text, TextInput, View } from "react-native";
import { api, ApiError, BiometricError, biometricAvailable, biometricUnavailableMessage, clearSession, getApiUrl, loadApiUrl, loadDevice, loadToken, logout, saveApiUrl, saveDevice, saveHybridToken, unlockBiometric, verifySession } from "./src/api";
import { reportCrash } from "./src/crashReport";
// Doit être chargé au démarrage : Android relance la tâche de position en arrière-plan sans ouvrir les écrans.
import "./src/liveLocation";
import { ErrorBoundary } from "./src/ErrorBoundary";
import { VISIT } from "./src/visit";
import { registerPushToken, requestDriverNotifications, unregisterPushToken } from "./src/driverNotifications";
import { useLandingAlert } from "./src/useLandingAlert";
import { SpotPrompt } from "./src/identity";
import { MissionScreen } from "./src/mission";
import { Earnings } from "./src/earnings";
import { Agenda, Cap, Messages, Radar, Compte } from "./src/screens";
import { applyTheme, BRAND, c, DEFAULT_STYLE, type ThemeMode, type ThemeStyle } from "./src/theme";
import { loadThemeMode, loadThemeStyle, saveThemeMode, saveThemeStyle } from "./src/themeStore";
import { ThemeChoice } from "./src/ThemeChoice";
import { OpeningSplash } from "./src/OpeningSplash";
import { SPLASH_COLORS } from "./src/openingSplash";
import { passwordRules, validNewPassword } from "./src/password-policy";
import { Btn, Card, Cond, Display, Script, Slab, Sticker, ThemePickerButton, ThemeToggle, useToast } from "./src/ui";

type Tab = "radar" | "cap" | "revenus" | "agenda" | "compte";

function PasswordField({ label, value, onChange, isNew = false, disabled }: { label: string; value: string; onChange: (v: string) => void; isNew?: boolean; disabled: boolean }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const sub = AppState.addEventListener("change", state => { if (state !== "active") setVisible(false); });
    return () => sub.remove();
  }, []);
  return <View style={{ gap: 5 }}>
    <Text style={{ color: c.ink, fontSize: 14, fontWeight: "600" }}>{label}</Text>
    <View style={{ flexDirection: "row", alignItems: "center", borderWidth: 1.5, borderColor: c.ink, borderRadius: 12, backgroundColor: c.white }}>
      <TextInput style={{ flex: 1, minWidth: 0, color: c.ink, fontSize: 17, paddingHorizontal: 12, paddingVertical: 12 }} accessibilityLabel={label} secureTextEntry={!visible} value={value} onChangeText={onChange} maxLength={128} autoCapitalize="none" autoCorrect={false} autoComplete={isNew ? "new-password" : "current-password"} editable={!disabled}/>
      <Pressable accessibilityRole="button" accessibilityLabel={visible ? "Masquer " + label.toLowerCase() : "Afficher " + label.toLowerCase()} accessibilityState={{ disabled }} disabled={disabled} onPress={() => setVisible(v => !v)} style={{ width: 48, minHeight: 48, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: 24, height: 15, borderRadius: 12, borderWidth: 2, borderColor: c.ink, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.ink }}/>
          {visible && <View style={{ position: "absolute", width: 27, height: 2, backgroundColor: c.ink, transform: [{ rotate: "-40deg" }] }}/>}
        </View>
      </Pressable>
    </View>
  </View>;
}

function Login({ onDone, dark, onToggleTheme, onChooseTheme, sessionExpired }: { onDone: () => void; dark: boolean; onToggleTheme: () => void; onChooseTheme: () => void; sessionExpired: boolean }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [method,setMethod]=useState<"password"|"activate"|"legacy">("password");
  const [password,setPassword]=useState("");
  const [confirmPassword,setConfirmPassword]=useState("");
  const [bio,setBio]=useState(false);
  const [bioAvailable, setBioAvailable] = useState(biometricAvailable);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [challenge,setChallenge]=useState(false);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") setBioAvailable(biometricAvailable());
    });
    return () => subscription.remove();
  }, []);
  function choose(m:typeof method){setMethod(m);setStep("phone");setCode("");setPassword("");setConfirmPassword("");setChallenge(false);setPendingToken(null);setErr("");}
  async function finish(r: { token: string; deviceKey?: string }) {
    if (r.deviceKey) {
      try { await saveDevice(r.deviceKey); }
      catch { throw new Error("Impossible de mémoriser cet appareil. Reconnectez-vous avec votre mot de passe."); }
    }
    try {
      await saveHybridToken(r.token, bio);
    } catch (error) {
      if (error instanceof BiometricError) {
        setPendingToken(r.token);
        setPassword("");
        setConfirmPassword("");
      }
      throw error;
    }
    onDone();
  }
  async function finishPending(biometric: boolean) {
    if (!pendingToken) return;
    setBusy(true);
    setErr("");
    try {
      await verifySession(pendingToken);
      await saveHybridToken(pendingToken, biometric);
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        choose("password");
        setErr("Votre session a expiré ou a été révoquée. Reconnectez-vous.");
      } else {
        setErr(error instanceof Error ? error.message : "Connexion impossible. Réessayez.");
      }
    } finally {
      setBusy(false);
    }
  }
  async function passwordLogin(){setBusy(true);setErr("");try{const key=await loadDevice();const r=await api<{token?:string;deviceKey?:string;requiresSms?:boolean}>("/driver/auth/password",{phone:phone.trim(),password,...(key?{deviceKey:key}:{}),...(step==="code"?{code:code.trim()}:{})});if(r.requiresSms){setChallenge(true);return;}if(!r.token)throw new Error("Session non reçue");await finish({token:r.token,deviceKey:r.deviceKey});}catch(e:any){setErr(e.message);}finally{setBusy(false);}}
  async function biometricLogin() {
    setBusy(true);
    setErr("");
    try {
      if (await unlockBiometric()) onDone();
      else setErr("Aucune session biométrique utilisable. Connectez-vous avec votre mot de passe pour réactiver la biométrie.");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Impossible de déverrouiller la session.");
    } finally {
      setBusy(false);
    }
  }
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState(sessionExpired ? "Votre session a expiré ou a été révoquée. Reconnectez-vous." : "");
  const [busy, setBusy] = useState(false);
  const [server, setServer] = useState(getApiUrl());
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  async function saveServer() {
    if (busy || pendingToken) return;
    try { setServer(await saveApiUrl(draft)); setEditing(false); setErr(""); } catch (e: any) { setErr(e.message); }
  }

  // Délai avant de pouvoir redemander un code (le serveur applique aussi sa propre limite).
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function sendCode() {
    if(method==="activate"&&(!validNewPassword(password)||password!==confirmPassword)){setErr("Respectez les critères du mot de passe et confirmez-le.");return;}
    setBusy(true); setErr("");
    try {
      const r = await api<{ resendInSeconds: number }>(method==="password"?"/driver/auth/device-code":"/driver/otp", { phone: phone.trim(),...(method==="password"?{password}:{}) });
      setStep("code"); setCode(""); setWait(r.resendInSeconds ?? 30);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function submit() {
    setBusy(true); setErr("");
    try {
      if(method==="activate"){if(!validNewPassword(password)||password!==confirmPassword)throw new Error("Respectez les critères du mot de passe et confirmez-le.");const r=await api<{token:string;deviceKey:string}>("/driver/auth/activate",{phone:phone.trim(),code:code.trim(),password});await finish(r);}
      else {const r=await api<{ token: string }>("/driver/login", { phone: phone.trim(), code: code.trim() });await saveHybridToken(r.token, false);onDone();}
    } catch (e: any) { setErr(e.message === "Identifiants invalides" ? "Code incorrect ou expiré" : e.message); } finally { setBusy(false); }
  }
  const input = { fontSize: 18, color: c.ink, paddingVertical: 10 } as const;
  const passwordReady=validNewPassword(password)&&password===confirmPassword;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.sky }}>
      <StatusBar style={dark ? "light" : "dark"} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 22, paddingTop: 32, gap: 16, paddingBottom: 48 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Display size={42} shadow={c.red}>{BRAND}</Display>
            <Script size={25}>L'app des chauffeurs</Script>
          </View>
          <ThemeToggle dark={dark} onToggle={onToggleTheme} />
        </View>
        <ThemePickerButton onPress={onChooseTheme} />
        <View style={{ gap: 4 }}>
          <Text style={{ color: c.onSky, fontSize: 24, fontWeight: "700" }}>{step==="code"?"Vérification SMS":method==="activate"?"Activer mon compte":method==="legacy"?"Connexion par code":"Bienvenue"}</Text>
          <Text style={{ color: c.onSky, fontSize: 14 }}>{step==="code"?"Saisissez le code à 6 chiffres.":"Accédez à votre espace chauffeur sécurisé."}</Text>
        </View>
        {!pendingToken&&step==="phone"&&<View style={{ flexDirection: "row", gap: 8 }}>
          {(["password","activate"] as const).map(m=><Pressable key={m} accessibilityRole="tab" accessibilityState={{selected:method===m,disabled:busy}} disabled={busy} onPress={()=>choose(m)} style={{ flex: 1, minHeight: 48, borderRadius: 12, borderWidth: 2, borderColor: c.ink, backgroundColor: method===m?c.yel:c.cream, justifyContent:"center", alignItems:"center", padding:8 }}>
            <Text style={{ color:c.ink, fontSize:14, fontWeight:"700", textAlign:"center" }}>{m==="password"?"Mot de passe":"Activer mon compte"}</Text>
          </Pressable>)}
        </View>}
        {pendingToken ? (
          <>
            {err ? <Card color={c.red}><Text style={{color:c.white,fontSize:14,fontWeight:"600"}}>{err}</Text></Card> : null}
            <Btn label="Continuer avec une connexion classique" disabled={busy} onPress={() => finishPending(false)} color={c.yel} />
            {bioAvailable && <Btn label="Réessayer la biométrie" disabled={busy} onPress={() => finishPending(true)} />}
            <Btn label="Revenir à la connexion" disabled={busy} onPress={() => choose("password")} />
          </>
        ) : step === "phone" ? (
          <>
            <Card>
              <Cond size={12} color={c.muted}>Téléphone</Cond>
              <TextInput testID="login-phone" style={input} placeholder="06 12 34 56 78" placeholderTextColor="#9a9ab0" keyboardType="phone-pad" value={phone} onChangeText={setPhone} autoCapitalize="none" autoComplete="tel" />
            </Card>
            {method==="password"&&<Card><PasswordField key="login" label="Mot de passe" value={password} onChange={v=>{setPassword(v);setChallenge(false);}} disabled={busy}/></Card>}
            {method==="activate"&&<Card style={{ gap: 12 }}>
              <Text style={{ color:c.ink, fontSize:13 }}>Première activation ou récupération autorisée par le support.</Text>
              <PasswordField key="new" label="Nouveau mot de passe" value={password} onChange={setPassword} isNew disabled={busy}/>
              <View style={{ gap: 5 }}>
                {passwordRules.map(rule=><Text key={rule.label} style={{ color:rule.test(password)?"#17663d":c.muted, fontSize:13 }}>{rule.test(password)?"✓":"○"}  {rule.label}</Text>)}
              </View>
              <PasswordField key="confirm" label="Confirmer le mot de passe" value={confirmPassword} onChange={setConfirmPassword} isNew disabled={busy}/>
              <Text style={{ color:password&&password===confirmPassword?"#17663d":c.muted, fontSize:13 }}>{password&&password===confirmPassword?"✓":"○"}  Les deux mots de passe correspondent</Text>
            </Card>}
            {method !== "legacy" && (bioAvailable || bio) && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Text style={{ flex: 1, color: c.onSky, fontSize: 14 }}>Protéger ma session par biométrie</Text>
                <Switch accessibilityLabel="Protéger ma session par biométrie" value={bio} disabled={busy}
                  onValueChange={value => {
                    if (!value || biometricAvailable()) {
                      setBio(value);
                      setErr("");
                    } else {
                      setBioAvailable(false);
                      setErr(biometricUnavailableMessage);
                    }
                  }} />
              </View>
            )}
            {err ? <Card color={c.red}><Text style={{color:c.white,fontSize:14,fontWeight:"600"}}>{err}</Text></Card> : null}
            {method==="password"?<><Btn label={busy?"Connexion…":bio?"Se connecter et activer la biométrie":"Se connecter avec le mot de passe"} onPress={passwordLogin} disabled={busy||phone.trim().length<6||!password} color={c.yel}/>{challenge&&<><Text style={{color:c.onSky,fontSize:14}}>Nouvel appareil ou autorisation expirée. Confirmez votre numéro par SMS.</Text><Btn label="Vérifier cet appareil par SMS" onPress={sendCode} disabled={busy||wait>0||!password}/></>}<Text style={{color:c.onSky,fontSize:13}}>Mot de passe oublié ? Contactez le support pour vérifier votre identité, puis activez de nouveau votre compte.</Text>{bioAvailable&&<Btn label="Déverrouillage biométrique" disabled={busy} onPress={biometricLogin}/>}<Btn label="Ancien compte ? Recevoir mon code SMS" disabled={busy||phone.trim().length<6} onPress={()=>{setMethod("legacy");setPassword("");setConfirmPassword("");setChallenge(false);setErr("");void (async()=>{setBusy(true);try{const r=await api<{resendInSeconds:number}>("/driver/otp",{phone:phone.trim()});setStep("code");setCode("");setWait(r.resendInSeconds??30);}catch(e:any){setErr(e.message);}finally{setBusy(false);}})();}}/></>:<Btn label={busy?"Envoi…":"Recevoir mon code"} onPress={sendCode} disabled={busy||phone.trim().length<6||method==="activate"&&!passwordReady||wait>0} color={c.yel}/>}
            {method!=="legacy"&&Platform.OS!=="web"&&!bioAvailable&&<Text style={{color:c.onSky,fontSize:13}}>{biometricUnavailableMessage}</Text>}
            {method==="password"&&<Text style={{color:c.onSky,fontSize:12}}>Le code SMS seul est réservé aux comptes non activés.</Text>}
          </>
        ) : (
          <>
            <Cond size={13} color={c.onSky}>Code envoyé par SMS au {phone.trim()}</Cond>
            <Card>
              <Cond size={12} color={c.muted}>Code à 6 chiffres</Cond>
              <TextInput testID="login-code" style={input} placeholder="••••••" placeholderTextColor="#9a9ab0" keyboardType="number-pad" value={code} onChangeText={setCode} maxLength={6} autoComplete="sms-otp" textContentType="oneTimeCode" />
            </Card>
            {err ? <Card color={c.red}><Text style={{color:c.white,fontSize:14,fontWeight:"600"}}>{err}</Text></Card> : null}
            <Btn label={busy ? "Connexion…" : "C'est parti"} onPress={method==="password"?passwordLogin:submit} disabled={busy || code.trim().length !== 6} color={c.yel} />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <View style={{ flex: 1 }}><Btn label={wait > 0 ? `Renvoyer (${wait} s)` : "Renvoyer le code"} onPress={sendCode} disabled={busy || wait > 0} /></View>
              <View style={{ flex: 1 }}><Btn label="Changer de numéro" onPress={() => { setStep("phone"); setErr(""); setChallenge(false); setCode(""); }} /></View>
            </View>
          </>
        )}
        {!pendingToken && (editing ? (
          <Card>
            <Cond size={12} color={c.muted}>Adresse du serveur</Cond>
            <TextInput testID="server-url" style={input} placeholder="http://192.168.1.20:3000" placeholderTextColor="#9a9ab0" autoCapitalize="none" autoCorrect={false} keyboardType="url" value={draft} onChangeText={setDraft} />
            <View style={{ flexDirection: "row", gap: 12, marginTop: 8 }}>
              <View style={{ flex: 1 }}><Btn label="Enregistrer" onPress={saveServer} disabled={busy} color={c.yel} /></View>
              <View style={{ flex: 1 }}><Btn label="Annuler" onPress={() => { setEditing(false); setErr(""); }} /></View>
            </View>
          </Card>
        ) : (
          <Pressable onPress={() => { setDraft(server); setEditing(true); }} disabled={busy} accessibilityLabel="Changer le serveur">
            <Cond size={11} color={c.onSky}>Serveur : {server} (changer)</Cond>
          </Pressable>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const TABS: { key: Tab; label: string }[] = [
  { key: "radar", label: "Radar" },
  { key: "cap", label: "Accueil" },
  { key: "revenus", label: "Revenus" },
  { key: "agenda", label: "Agenda" },
  // Tout ce qui n'est plus sur l'accueil carte : documents, versements, messages, thème, déconnexion…
  { key: "compte", label: "Compte" },
];

/** Bandeau permanent du mode Visite : personne ne doit confondre ces données fictives avec de vraies courses. */
function VisitBanner() {
  const statusBarInset = Platform.OS === "android" ? (NativeStatusBar.currentHeight ?? 24) : 0;
  return (
    <View
      accessibilityRole="header"
      style={{
        backgroundColor: "#f7b30a",
        paddingTop: statusBarInset + 5,
        paddingBottom: 5,
        paddingHorizontal: 12,
        alignItems: "center",
      }}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        style={{ color: "#0b2a4a", fontWeight: "900", fontSize: 12, letterSpacing: 0.3 }}
      >
        MODE VISITE · données fictives · rien n'est envoyé
      </Text>
    </View>
  );
}

function Root({ onReady }: { onReady: () => void }) {
  const [mode, setMode] = useState<ThemeMode>("light");
  // Style d'affichage choisi par le chauffeur : Classique par défaut, la charte du site (choix de l'utilisateur du 05/12/2026),
  // Bleu nuit, Signature ou Prestige en option. Un choix déjà mémorisé sur le téléphone est gardé.
  const [style, setStyle] = useState<ThemeStyle>(DEFAULT_STYLE);
  const [choosingTheme, setChoosingTheme] = useState(false);
  const [ready, setReady] = useState(false);
  // Mode Visite (APK à part, données fictives) : on entre directement, sans écran de connexion, et on y reste.
  const [authed, setAuthedState] = useState(VISIT);
  const setAuthed = (value: boolean) => setAuthedState(VISIT || value);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [notificationsReady, setNotificationsReady] = useState(false);
  const [tab, setTab] = useState<Tab>("cap");
  const [missionId, setMissionId] = useState<string | null>(null);
  const [showMessages, setShowMessages] = useState(false);
  const toast = useToast();
  useLandingAlert(authed && notificationsReady, toast.show);
  // Notifications push : le téléphone donne son jeton au serveur une fois connecté (offres même application fermée).
  useEffect(() => {
    if (authed && notificationsReady) void registerPushToken((path, body) => api(path, body));
  }, [authed, notificationsReady]);

  useEffect(() => {
    Promise.all([loadThemeMode(), loadThemeStyle(), loadApiUrl().then(() => loadToken())]).then(async ([m, st, saved]) => {
      const chosen = st ?? DEFAULT_STYLE;
      applyTheme(m, chosen);
      setMode(m);
      setStyle(chosen);
      if (!saved) return;
      try {
        await verifySession();
        setAuthed(true);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setSessionExpired(true);
          await clearSession();
        } else {
          setAuthed(true);
        }
      }
    }).catch(() => {}).finally(() => setReady(true));
  }, []);
  // Prévient l'écran d'ouverture que l'application est prête (il sort alors dès que l'animation est jouée).
  useEffect(() => { if (ready) onReady(); }, [ready]);
  useEffect(() => {
    // Mode Visite : ni demande d'autorisation de notifications, ni position, ni jeton push (rien n'est envoyé).
    if (!ready || VISIT) return;
    let active = true;
    void requestDriverNotifications().finally(() => {
      if (active) setNotificationsReady(true);
    });
    return () => { active = false; };
  }, [ready]);
  // Les couleurs sont lues à chaque rendu : on change la palette puis on remonte l'arbre (clé = thème) pour tout repeindre.
  const dark = mode === "dark";
  function toggleTheme() {
    const next: ThemeMode = dark ? "light" : "dark";
    applyTheme(next, style); setMode(next); void saveThemeMode(next);
  }
  function selectTheme(next: ThemeStyle) {
    applyTheme(mode, next); setStyle(next); setChoosingTheme(false); void saveThemeStyle(next);
  }
  const openThemeChoice = () => setChoosingTheme(true);
  const themePicker = choosingTheme && (
    <Modal visible animationType="fade" onRequestClose={() => setChoosingTheme(false)}>
      <ThemeChoice selected={style} onSelect={selectTheme} onClose={() => setChoosingTheme(false)} />
    </Modal>
  );
  const themeKey = `${style}:${mode}`;
  // Texte de la barre d'état : sombre seulement sur un fond clair (Classique et Signature en mode clair).
  const barStyle = !dark && style !== "prestige" && style !== "hopcab" ? "dark" : "light";

  useEffect(() => {
    if (!authed) return;
    let active = true;
    let checking = false;
    async function check() {
      if (!active || checking) return;
      checking = true;
      try {
        await verifySession();
      } catch (error) {
        if (active && error instanceof ApiError && error.status === 401) {
          await clearSession().catch(() => {});
          if (!active) return;
          setMissionId(null);
          setShowMessages(false);
          setSessionExpired(true);
          setAuthed(false);
        }
      } finally {
        checking = false;
      }
    }
    void check();
    const timer = setInterval(check, 30000);
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") void check();
    });
    return () => {
      active = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [authed]);

  // Position envoyée toutes les 30 s pour trier les offres par proximité.
  useEffect(() => {
    if (!authed || !notificationsReady) return;
    let stop = false;
    async function ping() {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== "granted" || stop) return;
        const p = await Location.getCurrentPositionAsync({});
        await api("/driver/location", { lat: p.coords.latitude, lng: p.coords.longitude });
      } catch { /* position facultative */ }
    }
    ping();
    const t = setInterval(ping, 30_000);
    return () => { stop = true; clearInterval(t); };
  }, [authed, notificationsReady]);

  if (!ready) return <View style={{ flex: 1, backgroundColor: c.sky, justifyContent: "center" }}><ActivityIndicator color={c.onSky} /></View>;
  if (!authed) return <>
    <Login key={themeKey} onDone={() => { setSessionExpired(false); setAuthed(true); }} sessionExpired={sessionExpired} dark={dark} onToggleTheme={toggleTheme} onChooseTheme={openThemeChoice} />
    {themePicker}
  </>;
  if (showMessages) {
    return (
      <SafeAreaView key={themeKey} style={{ flex: 1, backgroundColor: c.sky }}>
        <StatusBar style={dark ? "light" : "dark"} />
        <Messages onClose={() => setShowMessages(false)} notify={toast.show} openMission={setMissionId} />
        {toast.node}
        <SpotPrompt notify={toast.show} />
      </SafeAreaView>
    );
  }
  if (missionId) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.sky }}>
        <StatusBar style={barStyle} />
        {VISIT && <VisitBanner />}
        <MissionScreen rideId={missionId} onClose={() => setMissionId(null)} notify={toast.show} />
        {toast.node}
        <SpotPrompt notify={toast.show} />
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView key={themeKey} style={{ flex: 1, backgroundColor: c.sky }}>
      <StatusBar style={tab === "cap" ? "light" : barStyle} />
      {VISIT && <VisitBanner />}
      <View style={{ flex: 1 }}>
        {tab === "radar" && <Radar notify={toast.show} />}
        {tab === "cap" && <Cap dark={dark} onToggleTheme={toggleTheme} onChooseTheme={openThemeChoice} goRadar={() => setTab("radar")} onQuit={async () => { await unregisterPushToken((path, body) => api(path, body)); try{await logout();}catch{toast.show("Déconnexion locale ; révocation serveur non confirmée.");}finally{setAuthed(false);setMissionId(null);setShowMessages(false);} }} notify={toast.show} openMission={setMissionId} openMessages={() => setShowMessages(true)} />}
        {tab === "compte" && <Compte dark={dark} onToggleTheme={toggleTheme} onChooseTheme={openThemeChoice} goRadar={() => setTab("radar")} onQuit={async () => { await unregisterPushToken((path, body) => api(path, body)); try{await logout();}catch{toast.show("Déconnexion locale ; révocation serveur non confirmée.");}finally{setAuthed(false);setMissionId(null);setShowMessages(false);} }} notify={toast.show} openMission={setMissionId} openMessages={() => setShowMessages(true)} />}
        {tab === "revenus" && <Earnings notify={toast.show} />}
        {tab === "agenda" && <Agenda notify={toast.show} openMission={setMissionId} />}
        {toast.node}
        <SpotPrompt notify={toast.show} />
      </View>
      <View
        accessibilityRole="tablist"
        style={{
          minHeight: 68,
          flexDirection: "row",
          alignItems: "stretch",
          backgroundColor: c.cream,
          borderTopWidth: 1,
          borderColor: c.tabLine,
          paddingHorizontal: 8,
          paddingTop: 6,
          paddingBottom: 8,
        }}
      >
        {TABS.map((t) => {
          const selected = tab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              accessibilityRole="tab"
              accessibilityLabel={t.label}
              accessibilityState={{ selected }}
              style={{
                flex: 1,
                minHeight: 48,
                alignItems: "center",
                justifyContent: "center",
                gap: 7,
                paddingHorizontal: 2,
              }}
            >
              <View
                style={{
                  width: selected ? 28 : 0,
                  height: 3,
                  borderRadius: 2,
                  backgroundColor: c.tabActiveText,
                }}
              />
              <Text
                numberOfLines={1}
                style={{
                  color: selected ? c.tabActiveText : c.tabIdle,
                  fontSize: 12,
                  fontWeight: selected ? "700" : "600",
                }}
              >
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {themePicker}
    </SafeAreaView>
  );
}

// Erreurs JavaScript hors affichage (événements, promesses…) : signalées à l'équipe avant de laisser le comportement habituel.
const errorUtils = (globalThis as any).ErrorUtils;
if (errorUtils?.setGlobalHandler) {
  const previous = errorUtils.getGlobalHandler?.();
  errorUtils.setGlobalHandler((e: unknown, isFatal?: boolean) => { reportCrash(e, "global", Boolean(isFatal)); previous?.(e, isFatal); });
}

export default function App() {
  // Écran d'ouverture « La course » par-dessus l'application, pendant son démarrage (même animation que le site).
  const [splash, setSplash] = useState(true);
  const [readyAt, setReadyAt] = useState<number | null>(null);
  return (
    <ErrorBoundary label="Application">
      <View style={{ flex: 1, backgroundColor: SPLASH_COLORS.bg }}>
        <Root onReady={() => setReadyAt((t) => t ?? Date.now())} />
        {splash && <OpeningSplash readyAt={readyAt} onDone={() => setSplash(false)} />}
      </View>
    </ErrorBoundary>
  );
}
