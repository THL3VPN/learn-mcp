export function page(path: string) {
  const nonce = crypto.randomUUID();
  const login = path === "/sign-in",
    choose = path === "/company";
  return new Response(
    `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Stockroom · Connect</title>
<style>body{font:17px/1.5 system-ui;background:#eff5f4;color:#153234}main{max-width:26rem;margin:9vh auto;background:white;border-radius:16px;padding:2rem}button,input,select{display:block;width:100%;box-sizing:border-box;padding:.8rem;margin:.5rem 0 1rem;border:1px solid #aac;border-radius:8px;font:inherit}button{background:#12605a;color:white;cursor:pointer}p{overflow-wrap:anywhere}#error{color:#982523}</style>
<main><strong>STOCKROOM</strong><h1>${login ? "Sign in" : choose ? "Choose your company" : "Allow access?"}</h1>
<p id="details"></p><form>
${login ? "<label>Email<input type=email name=email autocomplete=username required></label><label>Password<input type=password name=password autocomplete=current-password required></label>" : choose ? "<label>Company<select required name=company></select></label>" : "<p>This connector can read your company’s sales reports, inspect the schema and compare spreadsheet data with normalized sales. Admins can also list company members.</p>"}
<button>${login || choose ? "Continue" : "Allow"}</button>${!login && !choose ? "<button value=deny>Deny</button>" : ""}</form>
<p id=error role=alert></p></main>
<script nonce="${nonce}">
const form=document.querySelector('form'), params=new URLSearchParams(location.search);
const oauth_query=params.toString(), api='/api/auth/';
document.querySelector('#details').textContent='Client ID: '+(params.get('client_id')||'unknown')+' · Scopes: '+(params.get('scope')||'default');
function fail(){document.querySelector('#error').textContent='Unable to continue. Check your credentials or reconnect from your AI client.'}
async function call(route,body){
 const r=await fetch(api+route,body?{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body)}:{});
 if(!r.ok) throw Error();
 return r.json()
}
if(location.pathname==='/company') call('organization/list').then(rows=>{
 for(const row of rows) form.company.add(new Option(row.name,row.id))
}).catch(fail);
form.onsubmit=async e=>{
 e.preventDefault();
 try{
 let result;
 if(location.pathname==='/sign-in') result=await call('sign-in/email',{email:form.email.value,password:form.password.value,oauth_query});
 else if(location.pathname==='/company'){
 await call('organization/set-active',{organizationId:form.company.value});
 result=await call('oauth2/continue',{postLogin:true,oauth_query});
 }else result=await call('oauth2/consent',{accept:e.submitter.value!=='deny',oauth_query});
 const target=result.url||result.redirect_uri;
 if(!target)throw Error();
 location.assign(target);
 }catch{fail()}
}
</script>`,
    {
      headers: {
        "Content-Type": "text/html;charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'`,
      },
    },
  );
}
