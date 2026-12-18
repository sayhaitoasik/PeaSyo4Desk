const assert=require('node:assert/strict');
const host=require('./coop-v12.cjs');
assert.equal(host.options([]).mode,'offline');
assert.equal(host.options(['12','connection','localhost']).duration,'2');
assert.equal(host.options(['11.18','media','localhost']).duration,'10');
for(const args of [['11.18','p2','localhost'],['12','p1'],['12','media','localhost','61'],['12','media','localhost','2','920'],['12','rest','localhost']]) assert.throws(()=>host.options(args));
assert.deepEqual(host.filtered('VIDEO_PAYLOAD_BYTES=100\r\nSECRET=data\nAUDIO_PAYLOAD_BYTES=99\nMEDIA_PAYLOADS_RECEIVED=YES\nP2_JOIN_CONFIRMED=NO\nVIDEO_GAPS=1 private'),['VIDEO_PAYLOAD_BYTES=100','AUDIO_PAYLOAD_BYTES=99','MEDIA_PAYLOADS_RECEIVED=YES','P2_JOIN_CONFIRMED=NO']);
assert.deepEqual(host.filtered('AUDIO_LOCK_MISSES=2\nAUDIO_PACKET_LIMIT=1\nAUDIO_BYTE_LIMIT=0\nAUDIO_BYTE_LIMIT=private'),
  ['AUDIO_LOCK_MISSES=2','AUDIO_PACKET_LIMIT=1','AUDIO_BYTE_LIMIT=0']);
console.log('V12_LAUNCHER_TEST_PASS');
assert.equal(host.options(['13','dual','localhost']).mode,'dual');
assert.equal(host.options(['13','cycle','localhost','30']).duration,'30');
for(const args of [['12','dual','localhost'],['13','cycle','localhost','19'],
  ['13','dual','localhost','9'],['13','cycle']]) assert.throws(()=>host.options(args));
const markers=['V13_HOST_SELF_TEST_PASS','P2_JOIN_ROUNDS=2','P2_LEFT_EVENTS=0',
  'P2_NEUTRAL_SENDS=2','VIDEO_BYTE_LIMIT=0','SEAT_TRIAL_COMPLETE=YES'];
assert.deepEqual(host.filtered([...markers,'P2_LEFT_EVENTS=private'].join('\n')),markers);
console.log('V13_LAUNCHER_TEST_PASS');
assert.equal(host.options(['14','pads']).mode,'pads');
assert.equal(host.options(['14','sticks','localhost','30']).mode,'sticks');
for(const args of [['13','sticks','localhost','30'],['13','pads'],['14','pads','localhost'],
  ['14','sticks','localhost','19'],['14','sticks']]) assert.throws(()=>host.options(args));
const padLines=['PAD_STEP=P1_CROSS_P2_CIRCLE','V14_HOST_SELF_TEST_PASS','OPPOSITE_MASK=3',
  'FINAL_NEUTRALS=2','V14_LOCAL_PADS_PASS','P1_AXIS_SENDS=13','P2_AXIS_SENDS=4'];
assert.deepEqual(host.filtered([...padLines,'PAD_STEP=secret','FINAL_NEUTRALS=2 extra'].join('\n')),padLines);
console.log('V14_LAUNCHER_TEST_PASS');
