import { runSystemOcr } from './system'

const OCR_SCRIPT = String.raw`
ObjC.import('Foundation')
ObjC.import('Vision')

function run() {
  const env = $.NSProcessInfo.processInfo.environment
  const imageURL = $.NSURL.fileURLWithPath(env.objectForKey('ABASE_OCR_IMAGE'))
  const width = Number(ObjC.unwrap(env.objectForKey('ABASE_OCR_WIDTH')))
  const height = Number(ObjC.unwrap(env.objectForKey('ABASE_OCR_HEIGHT')))
  const request = $.VNRecognizeTextRequest.alloc.init
  request.setRecognitionLevel($.VNRequestTextRecognitionLevelAccurate)
  request.setUsesLanguageCorrection(true)
  if (request.respondsToSelector('setAutomaticallyDetectsLanguage:')) {
    request.setAutomaticallyDetectsLanguage(true)
  }

  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions(imageURL, $({}))
  const error = Ref()
  if (!handler.performRequestsError($([request]), error)) {
    throw Error(ObjC.unwrap(error[0].localizedDescription))
  }

  const lines = []
  const results = request.results
  for (let i = 0; i < results.count; i++) {
    const observation = results.objectAtIndex(i)
    const candidate = observation.topCandidates(1).firstObject
    const box = observation.boundingBox
    lines.push({
      text: ObjC.unwrap(candidate.string),
      x: box.origin.x * width,
      y: (1 - box.origin.y - box.size.height) * height,
      width: box.size.width * width,
      height: box.size.height * height,
    })
  }
  lines.sort((a, b) => a.y - b.y || a.x - b.x)
  return JSON.stringify({ width, height, lines })
}
`

export async function runMacOcr(imagePath: string, width: number, height: number): Promise<string> {
  return runSystemOcr('/usr/bin/osascript', ['-l', 'JavaScript', '-e', OCR_SCRIPT], {
    ABASE_OCR_IMAGE: imagePath,
    ABASE_OCR_WIDTH: String(width),
    ABASE_OCR_HEIGHT: String(height),
  })
}
