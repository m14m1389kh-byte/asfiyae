const API = 'https://asfiyae-admin-api.m14m1389kh.workers.dev';
const panel = document.querySelector<HTMLDialogElement>('#customerAccount');
if (panel) {
  const fa = panel.dataset.lang === 'fa';
  const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = panel) => root.querySelector<T>(selector)!;
  const auth = $('[data-account-auth]'), home = $('[data-account-home]');
  const authForm = $('[data-auth-form]') as HTMLFormElement;
  const status = $('[data-auth-status]');
  let mode: 'login' | 'register' = 'login';
  let user: {id:string;email:string;displayName:string}|null = null;
  let activeThread = '';
  let sessionToken = '';
  try { sessionToken = sessionStorage.getItem('asfiyae-customer-session') || ''; } catch {}
  const t = (faText:string,enText:string) => fa ? faText : enText;
  const fmtDate = (value:string) => { try { return new Date(value).toLocaleDateString(fa?'fa-IR':'en-US'); } catch { return value; } };
  async function request(path:string, options:RequestInit = {}) {
    const response = await fetch(API + path, { ...options, credentials:'omit', cache:'no-store', headers:{ ...(options.body ? {'content-type':'application/json'} : {}), ...(sessionToken ? { authorization:'Bearer '+sessionToken } : {}), ...(options.headers||{}) } });
    const payload = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(payload.error || 'request_failed');
    return payload;
  }
  function showStatus(message:string, error=false) { status.textContent=message; status.dataset.state=error?'error':'success'; }
  function setMode(next:'login'|'register') {
    mode=next;
    $('[data-register-only]').toggleAttribute('hidden',mode!=='register');
    $('[data-auth-submit]').textContent=t(mode==='register'?'ساخت حساب':'ورود',mode==='register'?'Create account':'Sign in');
    $('[data-auth-switch]').textContent=t(mode==='register'?'حساب دارید؟ وارد شوید':'حساب ندارید؟ ثبت‌نام کنید',mode==='register'?'Already registered? Sign in':'New here? Create an account');
    $('[data-password-hint]').textContent=t('حداقل ۱۲ نویسه؛ رمز را در اختیار دیگران قرار ندهید.','At least 12 characters. Keep your password private.');
    $('[data-auth-lead]').textContent=t(mode==='register'?'برای ساخت حساب، نام، ایمیل و رمز عبور خود را وارد کنید.':'برای دسترسی به سفارش‌ها و پشتیبانی وارد شوید یا حساب بسازید.',mode==='register'?'Create an account with your name, email and password.':'Sign in or create an account to access orders and support.');
    (authForm.elements.namedItem('displayName') as HTMLInputElement).required=mode==='register';
    (authForm.elements.namedItem('password') as HTMLInputElement).autocomplete=mode==='register'?'new-password':'current-password';
    showStatus('');
  }
  function setLoggedIn(value:boolean) { auth.hidden=value; home.hidden=!value; }
  function node(tag:string, cls:string, text:string) { const el=document.createElement(tag); if(cls) el.className=cls; el.textContent=text; return el; }
  function empty(target:HTMLElement, text:string) { target.replaceChildren(node('p','account-empty',text)); }
  async function loadOverview() {
    if (!user) return;
    const [orders,favorites,threads] = await Promise.all([
      request('/api/customer/orders'), request('/api/customer/favorites'), request('/api/customer/support')
    ]);
    $('[data-stat-orders]').textContent=String(orders.orders.length);
    $('[data-stat-favorites]').textContent=String(favorites.favorites.length);
    const unread=threads.threads.reduce((total:any,item:any)=>total+Number(item.unread_count||0),0);
    $('[data-stat-unread]').textContent=String(unread);
    $('[data-order-count]').textContent=String(orders.orders.length);
    $('[data-support-count]').textContent=String(unread||threads.threads.length);
    await renderOrders(orders.orders);
    await renderFavorites(favorites.favorites);
    await renderThreads(threads.threads);
  }
  async function renderOrders(items:any[]) {
    const target=$('[data-orders-list]');
    target.replaceChildren();
    if (!items.length) return empty(target,t('هنوز سفارشی به حساب شما متصل نشده است.','No orders are linked to your account yet.'));
    const labels:any={new:t('ثبت‌شده','Received'),reviewing:t('در حال بررسی','Reviewing'),contact_needed:t('نیازمند ارتباط','Contact needed'),accepted:t('پذیرفته‌شده','Accepted'),completed:t('تکمیل‌شده','Completed'),rejected:t('ردشده','Declined')};
    for(const item of items){const card=node('article','account-item','');card.append(node('strong','',t('سفارش ','Order ')+item.id.slice(0,8).toUpperCase()),node('small','',labels[item.status]||item.status),node('small','',t('تاریخ ثبت: ','Created: ')+fmtDate(item.created_at)),node('small','',t('موعد تحویل: ','Due: ')+item.deadline));target.append(card);}
  }
  async function renderFavorites(ids:string[]) {
    const target=$('[data-favorites-list]');target.replaceChildren();
    const index:Record<string,string>={};
    if(!ids.length) return empty(target,t('هنوز اثری ذخیره نکرده‌اید.','You have not saved any work yet.'));
    for(const id of ids){const card=node('article','account-item','');card.append(node('strong','',index[id]||id));const link=node('a','','');link.setAttribute('href',(fa?'/q7n4-vx29-kp/fa/works/':'/q7n4-vx29-kp/en/works/')+encodeURIComponent(id)+'/');link.textContent=t('مشاهده اثر','View work');card.append(link);target.append(card);}
  }
  async function renderThreads(items:any[]) {
    const target=$('[data-threads-list]');target.replaceChildren();
    if(!items.length) return empty(target,t('هنوز گفت‌وگویی ندارید. از فرم بالا پیام جدیدی ارسال کنید.','No conversations yet. Start one using the form above.'));
    for(const item of items){const card=node('article','account-item','');card.append(node('strong','',item.subject),node('small','',t('آخرین فعالیت: ','Last activity: ')+fmtDate(item.last_message_at)));const open=node('button','',t('باز کردن گفت‌وگو','Open conversation'));open.type='button';open.addEventListener('click',()=>openThread(item.id,item.subject));card.append(open);target.append(card);}
  }
  async function openThread(id:string,subject:string) {
    activeThread=id;$('[data-chat-title]').textContent=subject;$('[data-threads-list]').hidden=true;$('[data-new-thread]').hidden=true;$('[data-chat]').hidden=false;
    await loadThread();
  }
  async function loadThread() {
    const result=await request('/api/customer/support/'+activeThread);
    const target=$('[data-chat-messages]');target.replaceChildren();
    for(const msg of result.messages){const bubble=node('article','account-message',msg.body);bubble.dataset.sender=msg.sender_type;bubble.append(node('small','',msg.sender_type==='admin'?t('پشتیبانی','Support'):t('شما','You')+' · '+fmtDate(msg.created_at)));target.append(bubble);}
    target.scrollTop=target.scrollHeight;
  }
  function setView(view:string) {
    panel.querySelectorAll<HTMLElement>('[data-view]').forEach(el=>el.hidden=el.dataset.view!==view);
    panel.querySelectorAll<HTMLButtonElement>('[data-account-view]').forEach(el=>el.classList.toggle('is-active',el.dataset.accountView===view));
    if(view==='overview') loadOverview().catch(()=>{});
  }
  async function enter(userData:any, token?:string) {
    if(token){sessionToken=token;try{sessionStorage.setItem('asfiyae-customer-session',token);}catch{}}
    user={id:userData.id,email:userData.email,displayName:userData.displayName};
    $('[data-user-name]').textContent=user.displayName;$('[data-user-email]').textContent=user.email;
    setLoggedIn(true);setView('overview');
    try {
      const data=await request('/api/customer/favorites');
      let guest:string[]=[];try{const saved=JSON.parse(localStorage.getItem('asfiyae-favorites')||'[]');if(Array.isArray(saved))guest=saved.filter((id:any)=>typeof id==='string');}catch{}
      const merged=[...new Set([...data.favorites,...guest])];
      await Promise.all(guest.map(slug=>request('/api/customer/favorites',{method:'POST',body:JSON.stringify({slug,enabled:true})}).catch(()=>null)));
      localStorage.setItem('asfiyae-favorites',JSON.stringify(merged));
      document.dispatchEvent(new CustomEvent('asfiyae:favorites-updated'));
      await loadOverview();
    } catch {}
  }
  async function refreshSession() {
    try { const data=await request('/api/customer/me');await enter(data.user); }
    catch { user=null;setLoggedIn(false); }
  }
  document.querySelectorAll('[data-account-open]').forEach(button=>button.addEventListener('click',()=>{if(!panel.open)panel.showModal();void refreshSession();}));
  $('[data-account-close]').addEventListener('click',()=>panel.close());
  panel.addEventListener('click',event=>{if(event.target===panel)panel.close();});
  $('[data-auth-switch]').addEventListener('click',()=>setMode(mode==='login'?'register':'login'));
  authForm.addEventListener('submit',async event=>{
    event.preventDefault();if(!authForm.reportValidity())return;
    const data=new FormData(authForm);
    const payload:any={email:String(data.get('email')||''),password:String(data.get('password')||'')};
    if(mode==='register')payload.displayName=String(data.get('displayName')||'');
    const submit=$('[data-auth-submit]') as HTMLButtonElement;submit.disabled=true;
    try {const result=await request('/api/customer/'+(mode==='register'?'register':'login'),{method:'POST',body:JSON.stringify(payload)});await enter(result.user,result.token);}
    catch(error){const code=error instanceof Error?error.message:'';const messages:any={email_exists:t('این ایمیل قبلاً ثبت شده است.','This email is already registered.'),invalid_credentials:t('ایمیل یا رمز عبور صحیح نیست.','Email or password is incorrect.'),weak_password:t('رمز عبور باید حداقل ۱۲ نویسه باشد.','Password must be at least 12 characters.'),invalid_email:t('ایمیل معتبر وارد کنید.','Enter a valid email address.'),invalid_name:t('نام نمایشی معتبر وارد کنید.','Enter a valid display name.')};showStatus(messages[code]||t('ارتباط برقرار نشد؛ دوباره تلاش کنید.','Request failed. Please try again.'),true);}
    finally{submit.disabled=false;}
  });
  panel.querySelectorAll<HTMLButtonElement>('[data-account-view]').forEach(button=>button.addEventListener('click',()=>setView(button.dataset.accountView!)));
  $('[data-account-bot]').addEventListener('click',()=>{panel.close();document.querySelector<HTMLButtonElement>('.as-launch')?.click();});
  $('[data-account-logout]').addEventListener('click',async()=>{try{await request('/api/customer/logout',{method:'POST'});}catch{}sessionToken='';try{sessionStorage.removeItem('asfiyae-customer-session');}catch{}user=null;setLoggedIn(false);setMode('login');});
  $('[data-new-thread]').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget as HTMLFormElement;if(!form.reportValidity())return;const data=new FormData(form);try{await request('/api/customer/support',{method:'POST',body:JSON.stringify({subject:data.get('subject'),body:data.get('body')})});form.reset();await loadOverview();}catch{showStatus(t('ارسال پیام ناموفق بود.','Could not send message.'),true);}});
  $('[data-chat-back]').addEventListener('click',()=>{$('[data-chat]').hidden=true;$('[data-threads-list]').hidden=false;$('[data-new-thread]').hidden=false;activeThread='';});
  $('[data-chat-form]').addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget as HTMLFormElement;const data=new FormData(form);try{await request('/api/customer/support/'+activeThread+'/messages',{method:'POST',body:JSON.stringify({body:data.get('body')})});form.reset();await loadThread();}catch{showStatus(t('ارسال پیام ناموفق بود.','Could not send message.'),true);}});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&panel.open)panel.close();});
  setMode('login');setLoggedIn(false);
  document.addEventListener('asfiyae:favorites-updated',()=>{if(user)loadOverview().catch(()=>{});});
}
