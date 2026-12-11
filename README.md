# 일본 버스노선 위성지도 (프로토타입)

일본 전역 항공사진/위성영상 위에 **버스노선(선)** 과 **버스정류장(점)** 을 표시하는 웹앱입니다.

- 노선을 누르면 사업자명·비고가 나오고, 같은 사업자의 노선이 노란색으로 강조됩니다.
- 정류장을 누르면 정류장명, 사업자, 경유 계통(노선) 목록과 버스 구분(민영/공영/커뮤니티)이 나옵니다.
- 줌 9 미만: 전국 개요 노선 / 줌 9 이상: 화면에 보이는 도도부현의 상세 노선을 자동으로 불러옴 / 줌 12 이상: 정류장 / 줌 15.5 이상: 정류장 이름
- 배경지도: 국토지리원 항공사진(기본), Esri 위성영상, 국토지리원 담색지도. 지명 라벨 겹쳐 보기 가능.
- 정류장명·사업자명 검색, 도도부현 바로가기.

## 실행 방법 (Windows / macOS 공통)

1. [Node.js](https://nodejs.org/) 20 이상 설치
2. 이 폴더에서 터미널(PowerShell 등)을 열고:

```bash
npm install
npm run data      # 국토수치정보에서 47개 도도부현 버스 데이터(약 180MB) 다운로드 + 변환
npm run dev       # http://localhost:5173 열기
```

일부 지역만 먼저 보고 싶으면:

```bash
npm run fetch-data -- 13 14 27   # 東京都, 神奈川県, 大阪府
npm run build-data
```

자동 다운로드가 실패하면 아래 페이지에서 `N07-22_XX_SHP.zip`, `P11-22_XX_SHP.zip`(XX = 도도부현 코드 01~47)을 직접 받아
`data/raw/` 폴더에 넣고 `npm run build-data` 를 실행하세요.

- 버스루트: https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N07-2022.html
- 버스정류장: https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P11-2022.html

배포용 정적 파일은 `npm run build` → `dist/` 폴더 (GitHub Pages, Netlify 등에 그대로 올릴 수 있음).

## 아이폰에 앱으로 설치하기 (Mac 필요 없음)

아이폰에서 쓰려면 이 앱을 인터넷 주소(https)에 올려야 합니다. 무료로 Windows에서 할 수 있어요.

1. PC에서 데이터 준비와 빌드:
   ```bash
   npm install
   npm run data
   npm run build      # dist 폴더가 생김 (앱 + 버스 데이터 전부)
   ```
2. 무료 호스팅에 `dist` 폴더 올리기 (둘 중 하나)
   - **Cloudflare Pages** (추천, 무료·무제한 트래픽): https://dash.cloudflare.com → 가입 → *Workers & Pages* → *Create* → *Pages* → *Upload assets* →
     프로젝트 이름 입력 → `dist` 폴더를 끌어다 놓기 → *Deploy*. `https://프로젝트이름.pages.dev` 주소가 생깁니다.
   - **Netlify**: https://app.netlify.com/drop 에 가입 후 `dist` 폴더를 끌어다 놓기.
3. 아이폰 **Safari**로 그 주소를 열고 → 아래쪽 **공유 버튼(□↑)** → **홈 화면에 추가** → *추가*.
4. 홈 화면의 "버스지도" 아이콘으로 실행하면 주소창 없이 앱처럼 전체 화면으로 열립니다.
   한 번 본 지역의 버스 데이터와 지도 사진은 기기에 저장돼서 다음부터 빨리 뜨고, 전파가 약해도 볼 수 있어요.

버스 데이터를 다른 서버에 따로 두려면 빌드할 때 주소를 지정하세요: `VITE_DATA_URL=https://example.com/data npm run build`

## 데이터·지도 출처와 이용 조건

| 항목 | 출처 | 조건 |
|---|---|---|
| 버스노선 | 국토수치정보 バスルートデータ (N07, 2022년판), 국토교통성 | CC BY 4.0 (출처 표시, 가공 사실 표시) |
| 버스정류장 | 국토수치정보 バス停留所データ (P11, 2022년판), 국토교통성 | CC BY 4.0 |
| 항공사진 | 地理院タイル 全国最新写真（シームレス）, 국토지리원 | 출처 표시 시 이용 가능 (국토지리원 콘텐츠 이용규약) |
| 위성영상 | Esri World Imagery | Esri 이용약관 (상용 서비스는 Esri 계약이 필요할 수 있음) |

참고: N07(2022) 노선 데이터에는 **사업자명**만 있고 계통 번호는 없습니다. 계통(노선) 이름은 정류장 데이터(P11)에서 볼 수 있습니다.
실제 운행 경로·시각까지 보려면 GTFS-JP(공공교통 오픈데이터) 연동이 다음 단계 후보입니다.

## 구조

```
scripts/fetch-data.mjs   국토수치정보 zip 다운로드 → data/raw/
scripts/build-data.mjs   zip(GeoJSON 또는 Shapefile) → public/data/ 경량 GeoJSON (단순화·좌표 반올림·도도부현별 분할)
src/main.js              MapLibre GL JS 지도, 지연 로딩, 클릭 팝업, 검색
src/style.css            UI 스타일 (아이폰에서는 하단 시트)
public/sw.js             오프라인 캐시 (서비스워커)
public/manifest.webmanifest, public/icons/  홈 화면 앱 설정·아이콘
```
