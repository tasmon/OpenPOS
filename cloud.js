// Browser deployments use Supabase; file:// desktop builds stay entirely local.
(function(){
  const enabled = location.protocol !== 'file:';
  let client = null;
  let user = null;
  let initializationError = null;
  let passwordRecovery = false;

  function loadSupabaseSdk(){
    return new Promise((resolve,reject)=>{
      if(window.supabase?.createClient) return resolve();
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
      script.onload = ()=>window.supabase?.createClient ? resolve() : reject(new Error('Supabase SDK failed to load'));
      script.onerror = ()=>reject(new Error('Unable to load Supabase SDK'));
      document.head.appendChild(script);
    });
  }

  async function initialize(){
    if(!enabled) return;
    try{
      const response = await fetch('/api/config',{cache:'no-store'});
      if(!response.ok) throw new Error(`Cloud configuration request failed (${response.status})`);
      const config = await response.json();
      if(!config.supabaseUrl || !config.supabaseAnonKey) throw new Error('Supabase is not configured on this deployment');
      await loadSupabaseSdk();
      client = window.supabase.createClient(config.supabaseUrl,config.supabaseAnonKey);
      client.auth.onAuthStateChange((event,session)=>{
        user = session?.user || null;
        if(event === 'PASSWORD_RECOVERY'){
          passwordRecovery = true;
          window.dispatchEvent(new Event('openpos-password-recovery'));
        }
      });
      const {data,error} = await client.auth.getSession();
      if(error) throw error;
      user = data.session?.user || null;
    }catch(error){
      initializationError = error;
      console.error('Cloud initialization failed:',error);
    }
  }

  function requireClient(){
    if(initializationError) throw initializationError;
    if(!client) throw new Error('Cloud service is unavailable. Check the deployment configuration and internet connection.');
    return client;
  }

  function requireUser(){
    const activeClient = requireClient();
    if(!user) throw new Error('Please sign in before accessing cloud data.');
    return {client:activeClient,user};
  }

  window.OpenPOSCloud = {
    enabled,
    initialize,
    isReady:()=>Boolean(client),
    isAuthenticated:()=>Boolean(user),
    isPasswordRecovery:()=>passwordRecovery,
    clearPasswordRecovery:()=>{ passwordRecovery=false; },
    currentUser:()=>user,
    getError:()=>initializationError,
    requireUser,
    async signIn(email,password){
      const {data,error} = await requireClient().auth.signInWithPassword({email,password});
      if(error) throw error;
      user = data.user;
      return user;
    },
    async signUp(email,password){
      const {data,error} = await requireClient().auth.signUp({email,password});
      if(error) throw error;
      user = data.session?.user || null;
      return {user:data.user,confirmed:Boolean(data.session)};
    },
    async signOut(){
      const {error} = await requireClient().auth.signOut();
      if(error) throw error;
      user = null;
    },
    async sendPasswordReset(email){
      const {error} = await requireClient().auth.resetPasswordForEmail(email,{redirectTo:location.origin});
      if(error) throw error;
    },
    async updatePassword(password){
      const {error} = await requireClient().auth.updateUser({password});
      if(error) throw error;
      passwordRecovery=false;
    }
  };
})();
