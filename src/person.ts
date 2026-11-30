import { ObjectDetector } from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'

let detector: Promise<ObjectDetector> | undefined

async function createDetector() {
  const response = await fetch('/models/efficientdet_lite0.tflite')
  if (!response.ok) throw new Error('Person model HTTP ' + response.status)
  const modelAssetBuffer = new Uint8Array(await response.arrayBuffer())
  return ObjectDetector.createFromOptions(
    { wasmLoaderPath, wasmBinaryPath },
    {
      baseOptions: { modelAssetBuffer, delegate: 'CPU' },
      runningMode: 'IMAGE',
      categoryAllowlist: ['person'],
      scoreThreshold: 0.5,
      maxResults: 1
    }
  )
}

export function loadPersonDetector() {
  detector ??= createDetector().catch(error => {
    detector = undefined
    throw error
  })
  return detector
}
