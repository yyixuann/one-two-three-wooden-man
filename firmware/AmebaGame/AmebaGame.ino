// Camera pipeline based on Ameba's official StreamRTSP/VideoOnly example.
// https://github.com/Ameba-AIoT/ameba-arduino-pro2/tree/main/Arduino_package/hardware/libraries/Multimedia/examples/StreamRTSP/VideoOnly
#include <WiFi.h>
#include <StreamIO.h>
#include <VideoStream.h>
#include <RTSP.h>
#include "secrets.h"
#if __has_include("config.h")
#include "config.h"
#else
#include "config.example.h"
#endif

#if ULTRASONIC_ENABLED
#if !defined(ULTRASONIC_MODEL_HCSR04) || ULTRASONIC_MODEL_HCSR04 != 1 || !defined(TRIG_PIN) || !defined(ECHO_PIN)
#error "Select HC-SR04 explicitly and configure both Arduino pin numbers."
#endif
static_assert(TRIG_PIN >= 0 && ECHO_PIN >= 0 && TRIG_PIN != ECHO_PIN, "Invalid ultrasonic pin configuration");
#endif

constexpr int channel = 0;
VideoSetting video(1280, 720, 20, VIDEO_H264, 0);
RTSP rtsp;
StreamIO stream(1, 1);
char ssid[] = WIFI_SSID;
char password[] = WIFI_PASSWORD;
bool streaming = false;
unsigned long lastInfo = 0;

void reportAddress() {
    Serial.print("IP ");
    Serial.println(WiFi.localIP());
    Serial.print("rtsp://");
    Serial.print(WiFi.localIP());
    Serial.print(":");
    Serial.println(rtsp.getPort());
}

void setup() {
    Serial.begin(115200);
    Serial.println("AmebaGame AMB82 Mini");
    while (WiFi.begin(ssid, password) != WL_CONNECTED) {
        Serial.println("Waiting for Wi-Fi");
        delay(2000);
    }

    video.setBitrate(1024 * 1024);
    Camera.configVideoChannel(channel, video);
    Camera.videoInit();
    rtsp.configVideo(video);
    rtsp.begin();
    stream.registerInput(Camera.getStream(channel));
    stream.registerOutput(rtsp);
    if (stream.begin() != 0) {
        Serial.println("StreamIO link start failed");
        return;
    }
    Camera.channelBegin(channel);
    streaming = true;
    reportAddress();
#if ULTRASONIC_ENABLED
    pinMode(TRIG_PIN, OUTPUT);
    digitalWrite(TRIG_PIN, LOW);
    pinMode(ECHO_PIN, INPUT);
#endif
}

void loop() {
    const unsigned long now = millis();
    if (streaming && now - lastInfo >= 10000) {
        lastInfo = now;
        reportAddress();
    }
#if ULTRASONIC_ENABLED
    static unsigned long lastSample = 0;
    if (streaming && now - lastSample >= 100) {
        lastSample = now;
        digitalWrite(TRIG_PIN, HIGH);
        delayMicroseconds(10);
        digitalWrite(TRIG_PIN, LOW);
        const unsigned long pulse = pulseIn(ECHO_PIN, HIGH, 26000);
        const float cm = pulse * 0.01715f;
        Serial.print("{\"type\":\"distance\",\"cm\":");
        if (pulse && cm >= 2.0f && cm <= 400.0f) Serial.print(cm, 1);
        else Serial.print("null");
        Serial.print(",\"ms\":");
        Serial.print(now);
        Serial.println("}");
    }
#endif
    delay(5);
}
