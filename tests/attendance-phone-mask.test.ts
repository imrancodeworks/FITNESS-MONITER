import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync('src/app/(dashboard)/attendance/page.tsx', 'utf8');
test('attendance denied-entry rows apply the staff phone masking setting before rendering', () => {
  assert.match(source, /shouldMaskPhones\(gymId, role\)/);
  assert.match(source, /role=\{ctx\.role\}.*since=\{since\}/);
  assert.match(source, /formatMemberPhone\(r\.member\.phoneNumber, maskPhones\)/);
  assert.doesNotMatch(source, /\{r\.member\.memberId\} · \{r\.member\.phoneNumber\}/);
});
