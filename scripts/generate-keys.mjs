import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const keys=Object.fromEntries(['OWNER_KEY','BROTHER_KEY','EMPLOYEE_KEY'].map(k=>[k,randomBytes(32).toString('hex')]));
writeFileSync('secrets-access.local.json',JSON.stringify(keys,null,2)+'\n',{flag:'wx',mode:0o600});
console.log('Generated secrets-access.local.json (ignored by Git). Upload using npx wrangler secret bulk secrets-access.local.json after initial deploy. Open this file privately to obtain the three access codes. Never commit or forward administrator codes.');
