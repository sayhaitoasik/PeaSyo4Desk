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
