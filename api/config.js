module.exports = (req,res)=>{
  const {SUPABASE_URL,supabaseUrl,SUPABASE_ANON_KEY,supabaseAnonKey} = process.env;
  const url = SUPABASE_URL || supabaseUrl;
  const anonKey = SUPABASE_ANON_KEY || supabaseAnonKey;
  if(!url || !anonKey) return res.status(503).json({error:'Supabase environment variables are not configured'});
  res.setHeader('Cache-Control','no-store');
  return res.status(200).json({supabaseUrl:url,supabaseAnonKey:anonKey});
};
