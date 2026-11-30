# 一二三木頭人｜別在她回頭時動

用 Ameba AMB82 Mini 玩恐怖版「一二三木頭人」。鬼偶背對時往設備前進，鬼偶回頭後停住。STOP 階段連續移動會觸發全畫面的鬼偶與電視故障效果。遊戲提供靜音、驚嚇效果開關，也支援系統的減少動態效果設定。

## 安裝與啟動

需要 Node.js **22.18 以上**。模擬模式可直接執行。使用實體 Ameba 相機時，請安裝 FFmpeg 並確認終端能執行 `ffmpeg -version`。Windows 也可將可攜版放在 `work/ffmpeg/bin/ffmpeg.exe`。 [FFmpeg 官方下載](https://ffmpeg.org/download.html)

在專案根目錄執行：

```powershell
npm ci
npm run build
npm start
```

開啟 [本機遊戲](http://127.0.0.1:8787/)。GitHub 提供程式檔案，遊戲服務由你自己的電腦執行。

在 Windows 上也可以雙擊 `outputs/Start-AmebaGame.cmd`。它會啟動本機服務，在預設瀏覽器開啟 [Windows 版遊戲入口](http://127.0.0.1:8792/)。遊玩時請保留啟動視窗。若希望一併帶入板子的設定，將 `local-settings.example.json` 複製為 `local-settings.json`，填入實際 RTSP 網址及 COM 埠。只填 RTSP 時會開啟影像練習，同時填入有效 COM 埠時會開啟正式遊戲。

### 遊戲模式

| 模式 | 開始條件 | 過關條件 |
| --- | --- | --- |
| 模擬模式 | 選擇模擬模式，按開始並完成校正 | 在「前進」按「前進一步」，進入終點距離 |
| Ameba 影像練習 | 接到實體相機的即時影格後按開始 | 撐過 60 秒 |
| Ameba 正式遊戲 | 有新影格、框內偵測到人物、有效距離落在起跑範圍，按開始並完成約 3 秒校正 | 在「前進」階段連續進入終點距離 |

正式模式的起跑距離預設 **300 ± 20 cm**，終點距離預設 **45 cm**。設定可調整起跑中心距離、終點距離，以及影像和距離的移動門檻。倒數下方會顯示超音波公分數、等待資料、無有效回波或逾時等狀態。正式遊戲倒數結束前未抵達終點會判負。

「前進」約 2–5 秒，鬼偶回頭前有 800 ms 寬限，「別動」約 2–4 秒。影像中斷、正式模式的距離資料逾時或分頁切到背景時會暫停；資料恢復後可重新校正再繼續。犯規時可按 `Esc` 提前關閉全畫面效果。

## Ameba 連線與韌體

1. 讓電腦與 AMB82 Mini 位於可互通的區網。開發板固定在終點，鏡頭與超音波朝向玩家。
2. 在 Arduino IDE 安裝 Realtek AmebaPro2 開發板套件，選擇 **Ameba AMB82 MINI**，並依實際鏡頭選擇 Camera Options。開啟 `firmware/AmebaGame/AmebaGame.ino`。 [Ameba 官方安裝與上傳說明](https://ameba-doc-arduino-sdk.readthedocs-hosted.com/en/latest/ameba_pro2/amb82-mini/Getting_Started/Getting%20Started%20with%20Ameba.html)
3. 把同目錄的 `secrets.example.h` 複製成 `secrets.h`，填入板子要使用的 Wi-Fi 設定。如需超音波，將 `config.example.h` 複製成 `config.h`，依實際接線修改。這兩個本機設定檔已排除於 Git。
4. 先在 Arduino IDE 按「驗證」，再選擇 Windows 實際辨識的 COM 埠上傳。若使用手動燒錄模式，按住 `UART_DOWNLOAD`、按一下 `RESET`，最後放開 `UART_DOWNLOAD`。上傳前先釋放遊戲與序列監控使用的 COM 埠。 [Ameba 官方操作步驟](https://ameba-doc-arduino-sdk.readthedocs-hosted.com/en/latest/ameba_pro2/amb82-mini/Getting_Started/Getting%20Started%20with%20Ameba.html)
5. 以 115200 baud 查看開機訊息，取得板子實際回報的 RTSP 網址。關閉序列監控後，將 RTSP 網址與 COM 埠填入遊戲並連線。例如 `rtsp://192.168.1.20:554/` 與 `COM4`。後端限制 RTSP 目標為使用者指定的私有 IPv4。
6. 看到新的影格、FPS 和超音波公分數後即可測正式遊戲。Windows 裝置管理員可確認 COM 埠號。若顯示 `Access denied`，先關閉 Arduino Serial Monitor、Serial Plotter 或其他占用程式再重連。

### HC-SR04 接線

超音波在範本中預設停用。使用 HC-SR04 時，把 `ULTRASONIC_ENABLED` 和 `ULTRASONIC_MODEL_HCSR04` 設為 `1`，並填入實際的 Arduino 腳位編號。這次專案設備確認的接法為 **TRIG → Arduino GPIO 2、ECHO → Arduino GPIO 1**。其他設備請依各自板子的腳位及電壓確認。5 V Echo 需要適當電平轉換或分壓並共地。

韌體每約 100 ms 透過序列埠輸出一行 JSON，例如 `{"type":"distance","cm":123.4,"ms":123456}`。回波等待上限為 26 ms。無回波或超出 2–400 cm 時，`cm` 為 `null`。

## 程式架構

- `firmware/AmebaGame/` 提供 1280×720、20 FPS 的 RTSP 串流與超音波序列資料，以 [Ameba 官方 VideoOnly 範例](https://github.com/Ameba-AIoT/ameba-arduino-pro2/blob/main/Arduino_package/hardware/libraries/Multimedia/examples/StreamRTSP/VideoOnly/VideoOnly.ino) 為基礎。
- `server/` 透過本機 FFmpeg 轉碼 JPEG，再用 WebSocket 傳到瀏覽器。距離訊息會驗證範圍、新鮮度並做中位數濾波。
- `src/` 是 Vite 與 TypeScript 前端，負責遊戲狀態、虛線框、動作判定與驚嚇效果。正式開局由瀏覽器在本機執行 [MediaPipe EfficientDet-Lite0](https://developers.google.com/edge/mediapipe/solutions/vision/object_detector#efficientdet-lite0-model-recommended) 判斷框內是否有人。模型及授權在 `public/models/`。
- 服務預設只綁定 `127.0.0.1`，玩家影格在記憶體內處理，不錄影或上傳。STOP 的動作分數反映框內畫面變化，因此請固定鏡頭並避免其他人在框內移動。

## 開發與驗證

```powershell
npm run check
npm test
npm run build
```

開發時啟動 `npm run backend`，另開終端執行 `npm run dev`，開啟 [Vite 開發頁](http://127.0.0.1:5173/)。開發頁預設將裝置連線代理到 `127.0.0.1:8787`，也可以用 `AMEBA_GAME_PORT` 指定正式建置的本機服務埠。

已驗證型別檢查、13 項測試、正式建置、瀏覽器的勝負流程與真實 Ameba 相機串流。瀏覽器的正式模式距離流程使用可控測試資料驗證；實際 COM4 最近一次檢查仍出現 `Access denied`，HC-SR04 到遊戲網頁的完整連線尚待實機確認。
