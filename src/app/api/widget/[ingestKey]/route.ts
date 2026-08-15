/**
 * GET /api/widget/:ingestKey
 *
 * Serves a self-contained, dependency-free JavaScript snippet that injects a
 * lead-capture form into any webpage.
 *
 * Business includes ONE tag on their site:
 *   <script src="https://velolead.app/api/widget/YOUR_INGEST_KEY"></script>
 *   <div data-velolead-form></div>
 *
 * The script finds [data-velolead-form], renders a form, and POSTs submissions
 * to /api/webhooks/inbound/:key. Styling is minimal and inherits the page font.
 */
import { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { rateLimit, clientIp } from "@/lib/rateLimit";

const CACHE_SECONDS = 3600; // 1 hour

export async function GET(
  req: NextRequest,
  { params }: { params: { ingestKey: string } }
) {
  // Generous limit — the script is cached/static, this just blunts scraping abuse.
  const rl = await rateLimit(`widget:${clientIp(req)}`, 120, 60);
  if (!rl.ok) {
    return new Response("// rate limited", {
      status: 429,
      headers: { "Content-Type": "application/javascript", "Retry-After": String(rl.retryAfter) },
    });
  }

  const { ingestKey } = params;
  const base = env.NEXT_PUBLIC_APP_URL;

  // The script is intentionally terse to keep the payload small.
  // Human-readable version is in src/sources/website/websiteFormSource.ts.
  const js = `(function(){
var K="${ingestKey}",B="${base}",A="velolead",S="style";
var mounts=document.querySelectorAll("[data-"+A+"-form]");
if(!mounts.length){console.warn("[Velolead] No <div data-velolead-form> found.");return;}
var css="[data-vlf] *{box-sizing:border-box}[data-vlf] form{font-family:inherit;max-width:420px;width:100%}[data-vlf] input,[data-vlf] textarea,[data-vlf] select{display:block;width:100%;margin:6px 0 10px;padding:10px 12px;border:1px solid #d1d5db;border-radius:6px;font-size:15px;font-family:inherit;background:#fff;outline:none}[data-vlf] input:focus,[data-vlf] textarea:focus{border-color:#2563eb;box-shadow:0 0 0 2px #dbeafe}[data-vlf] textarea{height:80px;resize:vertical}[data-vlf] button[type=submit]{display:block;width:100%;padding:12px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:16px;font-weight:700;margin-top:4px}[data-vlf] button[type=submit]:hover{background:#1d4ed8}[data-vlf] .vlf-msg{padding:10px 12px;border-radius:6px;margin-top:8px;font-size:14px;display:none}[data-vlf] .vlf-ok{background:#dcfce7;color:#15803d}[data-vlf] .vlf-err{background:#fee2e2;color:#b91c1c}[data-vlf] label{font-size:13px;font-weight:600;color:#374151}";
var el=document.createElement("style");el.textContent=css;document.head.appendChild(el);
mounts.forEach(function(m){
  m.setAttribute("data-vlf","1");
  m.innerHTML='<form><label>Name*</label><input name="name" placeholder="Arjun Mehta" required><label>Phone*</label><input name="phone" type="tel" placeholder="+91 98765 43210" required><label>Email</label><input name="email" type="email" placeholder="arjun@example.com"><label>What are you looking for?</label><textarea name="message" placeholder="Tell us what you are looking for..."></textarea><button type="submit">Send Enquiry</button><div class="vlf-msg"></div></form>';
  m.querySelector("form").onsubmit=function(e){
    e.preventDefault();
    var d=new FormData(e.target),btn=m.querySelector("button[type=submit]"),msg=m.querySelector(".vlf-msg");
    btn.disabled=true;btn.textContent="Sending…";
    fetch(B+"/api/webhooks/inbound/"+K,{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name:d.get("name"),phone:d.get("phone"),email:d.get("email"),message:d.get("message")})
    }).then(function(r){return r.json()}).then(function(){
      msg.className="vlf-msg vlf-ok";msg.style.display="block";
      msg.textContent="Thank you! We'll be in touch shortly.";
      e.target.reset();btn.style.display="none";
    }).catch(function(){
      msg.className="vlf-msg vlf-err";msg.style.display="block";
      msg.textContent="Something went wrong. Please try again.";
      btn.disabled=false;btn.textContent="Send Enquiry";
    });
  };
});
})();`;

  return new Response(js, {
    headers: {
      "Content-Type":  "application/javascript",
      "Cache-Control": `public, max-age=${CACHE_SECONDS}`,
      "Access-Control-Allow-Origin": "*",
    },
  });
}
