import 'dotenv/config';
import {createClient} from '@supabase/supabase-js';
import {runScheduledBackup} from './backups.js';

try{
  if(!process.env.SUPABASE_URL||!process.env.SUPABASE_SERVICE_ROLE_KEY)throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to copy private Storage files.');
  const client=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const result=await runScheduledBackup(client);
  console.log(`Backup completed: ${result.id} (${result.sizeBytes} bytes, ${result.objectCount} objects).`);
}catch(error){
  console.error(`Backup failed: ${error.message}`);
  process.exitCode=1;
}
