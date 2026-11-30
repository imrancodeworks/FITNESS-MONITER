import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path: string) => readFileSync(path, 'utf8');
test('all staff attendance and receipt views enforce phone masking before exposing WhatsApp links', () => {
  const attendance = source('src/app/(dashboard)/attendance/page.tsx');
  assert.match(attendance, /shouldMaskPhones\(gymId, role\)/);
  assert.match(attendance, /role=\{ctx\.role\}.*since=\{since\}/);
  assert.match(attendance, /formatMemberPhone\(r\.member\.phoneNumber, maskPhones\)/);
  assert.doesNotMatch(attendance, /\{r\.member\.memberId\} · \{r\.member\.phoneNumber\}/);

  const receipts = source('src/app/(dashboard)/receipts/page.tsx');
  assert.match(receipts, /shouldMaskPhones\(gym\.id, ctx\.role\)/);
  assert.match(receipts, /href=\{isMasked \? null : shareLink\(/);

  const receipt = source('src/app/(dashboard)/receipts/[id]/page.tsx');
  assert.match(receipt, /shouldMaskPhones\(gym\.id, ctx\.role\)/);
  assert.match(receipt, /payment\.isReversed \|\| isMasked \? null : shareLink\(/);
});
