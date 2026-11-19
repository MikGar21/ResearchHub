import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
const envPath='server/.env';
let env=fs.readFileSync(envPath,'utf8');
if(!/^ADMIN_BOOTSTRAP_TOKEN=/m.test(env)){
  const token=randomBytes(32).toString('hex');
  fs.appendFileSync(envPath,`${env.endsWith('\n')?'':'\r\n'}ADMIN_BOOTSTRAP_TOKEN=${token}\r\n`);
  console.log('Created a one-time bootstrap token in server/.env. Token value was not printed.');
}else console.log('ADMIN_BOOTSTRAP_TOKEN already exists; left it unchanged.');
