export const config = {
  api: { bodyParser: { sizeLimit: "5mb" } }
};

// Pro 버전 (1회 70 크레딧, 수치형 점수 제공)
const AILAB_URL = "https://www.ailabapi.com/api/portrait/analysis/skin-analysis-pro";
const MAX_ATTEMPTS = 3;

function buildForm(imageBuffer) {
  const form = new FormData();
  form.append("image", new Blob([imageBuffer], { type: "image/jpeg" }), "face.jpg");
  return form;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error_code: "METHOD_NOT_ALLOWED", message: "POST only" });
  }

  const key = process.env.AILAB_API_KEY;
  if (!key) {
    return res.status(500).json({ error_code: "SERVER_KEY_MISSING", message: "서버 키가 설정되지 않았습니다." });
  }

  const { imageBase64 } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== "string") {
    return res.status(400).json({ error_code: "NO_IMAGE", message: "사진 데이터가 없습니다." });
  }

  const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, "");
  const imageBuffer = Buffer.from(base64Data, "base64");
  if (imageBuffer.length === 0 || imageBuffer.length > 8 * 1024 * 1024) {
    return res.status(400).json({ error_code: "IMAGE_SIZE", message: "사진 크기가 올바르지 않습니다." });
  }

  const started = Date.now();
  let upstream = null;
  let text = "";

  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      upstream = await fetch(AILAB_URL, {
        method: "POST",
        headers: { "ailabapi-api-key": key },
        body: buildForm(imageBuffer)
      });
      text = await upstream.text();

      // 벤더 안내: 503(AI_SERVICE_FLOW_RESTRICTION)이면 2~5초 랜덤 간격으로 재시도
      if (upstream.status !== 503) break;
      if (attempt < MAX_ATTEMPTS) await sleep(2000 + Math.random() * 3000);
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return res.status(502).json({ error_code: "BAD_UPSTREAM_RESPONSE", message: "분석 서버 응답을 읽을 수 없습니다." });
    }

    const ms = Date.now() - started;
    // 응답 시간 자체 기록 (벤더 로그 미제공). 이미지는 기록하지 않음.
    console.log(JSON.stringify({
      event: "skin_analysis",
      ms,
      http_status: upstream.status,
      request_id: data.request_id || null,
      error_code: data.error_detail?.code || null
    }));

    // 벤더 상태 코드를 그대로 전달 (200이 아니면 실패로 처리되도록)
    return res.status(upstream.status).json(data);
  } catch (err) {
    return res.status(502).json({ error_code: "UPSTREAM_UNREACHABLE", message: "분석 서버에 연결하지 못했습니다." });
  }
}
