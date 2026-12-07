/* 프리퀀시 스튜디오 서비스워커
   - HTML/문서: network-first (새 배포를 즉시 반영, 오프라인이면 캐시)
   - 그 외 정적 자산: stale-while-revalidate (빠른 로딩 + 백그라운드 갱신)
*/
'use strict';

var VERSION = 'freq-studio-v1.0.0';
var CACHE = VERSION;

var PRECACHE = [
  './',
  './index.html',
  './css/styles.css',
  './js/core.js',
  './js/audio.js',
  './js/osc.js',
  './js/piano.js',
  './js/drums.js',
  './js/random.js',
  './js/viz.js',
  './js/app.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // 한 파일이 없어도 설치가 통째로 실패하지 않게 개별 처리
      return Promise.all(PRECACHE.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { return null; });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE) return caches.delete(key);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (event) {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

function isHTML(request) {
  if (request.mode === 'navigate') return true;
  if (request.destination === 'document') return true;
  var accept = request.headers.get('accept') || '';
  return accept.indexOf('text/html') !== -1;
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  if (isHTML(request)) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).then(function (response) {
        if (response && response.ok) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) { cache.put(request, copy); });
        }
        return response;
      }).catch(function () {
        return caches.match(request).then(function (hit) {
          return hit || caches.match('./index.html').then(function (fallback) {
            return fallback || new Response(
              '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>오프라인</title><body style="background:#0B0D12;color:#E9EEF7;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h1 style="font-size:18px">오프라인 상태예요</h1><p style="color:#8B95A8;font-size:13px">한 번 접속한 뒤에는 오프라인에서도 열립니다.</p></div></body>',
              { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            );
          });
        });
      })
    );
    return;
  }

  event.respondWith(
    fetch(request).then(function (response) {
      if (response && response.ok) {
        var copy = response.clone();
        caches.open(CACHE).then(function (cache) { cache.put(request, copy); });
      }
      return response;
    }).catch(function () {
      return caches.match(request).then(function (hit) {
        return hit || Response.error();
      });
    })
  );
});
