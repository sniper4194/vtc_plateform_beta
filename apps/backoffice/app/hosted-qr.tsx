"use client";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

/**
 * QR code d'une page de réservation, à poser dans l'hôtel : le client le scanne et réserve lui-même (français ou anglais,
 * besoins dont « conductrice demandée », paiement à bord). Le code d'accès peut être inclus dans le QR (jamais enregistré ici :
 * seule son empreinte est gardée côté serveur) ; quiconque photographie l'affiche peut alors réserver au compte de l'hôtel.
 */
export function QrTool({ url, name, needsCode }: { url: string; name: string; needsCode: boolean }) {
  const [code, setCode] = useState("");
  const [svg, setSvg] = useState("");
  const [png, setPng] = useState("");
  const link = code.trim() ? `${url}?code=${encodeURIComponent(code.trim())}` : url;
  useEffect(() => {
    // Correction d'erreur « M » : lisible même un peu abîmé ou mal éclairé.
    QRCode.toString(link, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#14172b", light: "#ffffff" } }).then(setSvg).catch(() => setSvg(""));
    QRCode.toDataURL(link, { errorCorrectionLevel: "M", margin: 2, width: 1024, color: { dark: "#14172b", light: "#ffffff" } }).then(setPng).catch(() => setPng(""));
  }, [link]);

  function poster() {
    const w = window.open("", "_blank");
    if (!w) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Affiche CliCab · ${esc(name)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Alfa+Slab+One&family=Anton&family=Rozha+One&display=swap" rel="stylesheet">
<style>
@page{size:A5;margin:0}*{box-sizing:border-box}body{margin:0;background:#8fd0f5;font-family:system-ui,sans-serif;color:#14172b;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.p{width:148mm;min-height:210mm;padding:12mm;display:flex;flex-direction:column;align-items:center;gap:6mm}
h1{font-family:'Rozha One',serif;font-size:40pt;margin:0;color:#ee2a14;text-shadow:3px 3px 0 #f5eedd}
.sub{font-family:'Anton',sans-serif;letter-spacing:1px;text-transform:uppercase;font-size:13pt;text-align:center}
.card{background:#f5eedd;border:3px solid #14172b;border-radius:14px;box-shadow:6px 6px 0 #14172b;padding:7mm;display:flex;flex-direction:column;align-items:center;gap:3mm;width:100%}
.qr{width:70mm;height:70mm;background:#fff;border:3px solid #14172b;border-radius:8px;padding:2mm}.qr svg{width:100%;height:100%}
.scan{font-family:'Alfa Slab One',serif;font-size:16pt;background:#f7b30a;border:3px solid #14172b;border-radius:999px;padding:1mm 6mm}
.pts{list-style:none;padding:0;margin:0;font-size:10.5pt;line-height:1.6;text-align:center}.pts b{font-family:'Anton',sans-serif;font-weight:400;letter-spacing:.5px}
.foot{font-size:8pt;text-align:center;opacity:.8}
@media screen{body{display:flex;justify-content:center;padding:20px}.p{box-shadow:0 0 0 1px #0002}}
</style></head><body><div class="p">
<h1>CliCab</h1>
<div class="sub">${esc(name)}<br>Votre chauffeur privé · Your private driver</div>
<div class="card">
<div class="scan">Scannez · Scan</div>
<div class="qr">${svg}</div>
<ul class="pts">
<li><b>AÉROPORTS &amp; GARES</b> · réservez en 1 minute<br><span lang="en">Airports &amp; stations · book in 1 minute</span></li>
<li><b>CONDUCTRICE SUR DEMANDE</b> · <span lang="en">female driver on request</span></li>
<li><b>SIÈGE ENFANT, ANIMAL, FAUTEUIL</b> · <span lang="en">child seat, pet, wheelchair</span></li>
<li><b>PAIEMENT À BORD PAR CARTE</b> · <span lang="en">pay by card on board</span></li>
</ul>
</div>
<div class="foot">Prix fixe annoncé avant de réserver · Fixed price shown before booking<br>${esc(link.replace(/\?code=.*/, ""))}</div>
</div><script>document.fonts.ready.then(()=>setTimeout(()=>print(),300))</script></body></html>`);
    w.document.close();
  }

  return (
    <div className="card" style={{ marginTop: 10, display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }} data-testid="qr-tool">
      {svg ? <div style={{ width: 170, height: 170, background: "#fff", padding: 6, border: "2px solid var(--ink)", borderRadius: 8 }} dangerouslySetInnerHTML={{ __html: svg }} aria-label="QR code de la page de réservation" /> : <div className="muted">QR code…</div>}
      <div style={{ flex: 1, minWidth: 240, display: "flex", flexDirection: "column", gap: 8 }}>
        <b>QR code à poser dans l'hôtel</b>
        <span className="muted" style={{ fontSize: 13 }}>Le client le scanne avec son téléphone et réserve lui-même, en français ou en anglais : besoins (dont « conductrice demandée »), paiement à bord.</span>
        {needsCode && (
          <label className="muted" style={{ fontSize: 13 }}>Code d'accès à inclure (facultatif, n'est pas enregistré)
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="code d'accès de la page" style={{ display: "block", marginTop: 4, minWidth: 220 }} />
            <span style={{ display: "block" }}>Inclus : le client n'a rien à taper, mais toute personne qui photographie l'affiche peut réserver au compte de l'hôtel. Non inclus : la réception lui donne le code.</span>
          </label>
        )}
        <div className="row" style={{ gap: 8 }}>
          {png && <a className="btn" href={png} download={`qr-clicab-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`}>Télécharger le QR (PNG)</a>}
          <button className="btn primary" disabled={!svg} onClick={poster}>Imprimer l'affiche (A5)</button>
        </div>
        <code style={{ fontSize: 12, wordBreak: "break-all" }}>{link}</code>
      </div>
    </div>
  );
}
