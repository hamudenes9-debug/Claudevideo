import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { FileTransfer } from '@capacitor/file-transfer';

const MODEL_FILE = 'Qwen2.5-3B-Instruct-Q4_K_M.gguf';
const PART_FILE = `${MODEL_FILE}.part`;
const MODEL_URL = 'https://huggingface.co/bartowski/Qwen2.5-3B-Instruct-GGUF/resolve/main/Qwen2.5-3B-Instruct-Q4_K_M.gguf?download=true';
const MIN_MODEL_BYTES = 1_500_000_000;
let context = null;

function nativePath(uri) {
  if (!uri) throw new Error('Android model dosyası yolu alınamadı.');
  return decodeURIComponent(uri.replace(/^file:\/\//, ''));
}

async function fileUri(path) {
  const result = await Filesystem.getUri({ path, directory: Directory.Data });
  return result.uri;
}

async function modelInfo() {
  if (!Capacitor.isNativePlatform()) return { supported: false, downloaded: false, loaded: false };
  try {
    const stat = await Filesystem.stat({ path: MODEL_FILE, directory: Directory.Data });
    return { supported: true, downloaded: stat.size >= MIN_MODEL_BYTES, size: stat.size, loaded: Boolean(context) };
  } catch (_) {
    return { supported: true, downloaded: false, loaded: Boolean(context) };
  }
}

async function downloadModel(onProgress = () => {}) {
  if (!Capacitor.isNativePlatform()) throw new Error('Cihaz içi model yalnızca Android APK’da kullanılabilir.');
  const targetUri = await fileUri(PART_FILE);
  const listener = await FileTransfer.addListener('progress', event => {
    if (event.type !== 'download' || !event.url.includes('Qwen2.5-3B-Instruct-Q4_K_M.gguf')) return;
    const total = event.lengthComputable && event.contentLength > 0 ? event.contentLength : 0;
    onProgress({ bytes: event.bytes, total, percent: total ? Math.min(100, Math.floor(event.bytes * 100 / total)) : 0 });
  });
  try {
    await Filesystem.deleteFile({ path: PART_FILE, directory: Directory.Data }).catch(() => {});
    await Filesystem.deleteFile({ path: MODEL_FILE, directory: Directory.Data }).catch(() => {});
    await FileTransfer.downloadFile({
      url: MODEL_URL,
      path: targetUri,
      progress: true,
      connectTimeout: 60_000,
      readTimeout: 120_000,
    });
    const temporary = await Filesystem.stat({ path: PART_FILE, directory: Directory.Data });
    if (temporary.size < MIN_MODEL_BYTES) throw new Error('İndirilen dosya beklenenden küçük; bağlantıyı kontrol edip yeniden dene.');
    await Filesystem.rename({ from: PART_FILE, to: MODEL_FILE, directory: Directory.Data });
  } catch (error) {
    await Filesystem.deleteFile({ path: PART_FILE, directory: Directory.Data }).catch(() => {});
    throw error;
  } finally {
    await listener.remove();
  }
  return modelInfo();
}

async function loadModel(onProgress = () => {}) {
  if (!Capacitor.isNativePlatform()) throw new Error('Cihaz içi model yalnızca Android APK’da kullanılabilir.');
  if (context) return context.model;
  const info = await modelInfo();
  if (!info.downloaded) throw new Error('Önce 3B modeli indir.');
  const uri = await fileUri(MODEL_FILE);
  const { initLlama } = await import('llama-cpp-capacitor');
  context = await initLlama({
    model: nativePath(uri),
    n_ctx: 2048,
    n_batch: 128,
    n_threads: 4,
    n_gpu_layers: 0,
    use_mmap: true,
  }, onProgress);
  return context.model;
}

async function complete(messages, onToken = () => {}) {
  if (!context) throw new Error('Önce cihazdaki 3B modeli yükle.');
  // Use Qwen2.5's ChatML template directly. The plugin's messages helper assumes
  // chatTemplates metadata that is absent from some llama.cpp Android builds.
  const prompt = messages.map(message => {
    const role = ['system', 'user', 'assistant'].includes(message.role) ? message.role : 'user';
    const content = String(message.content || '');
    return `<|im_start|>${role}\n${content}\n<|im_end|>`;
  }).join('\n') + '\n<|im_start|>assistant\n';
  const result = await context.completion({
    prompt,
    stop: ['<|im_end|>', '<|endoftext|>'],
    n_predict: 384,
    temperature: 0.65,
    top_p: 0.85,
    emit_partial_completion: true,
  }, event => onToken(event.token || event.content || ''));
  return result.text || result.content || '';
}

async function unloadModel() {
  if (context) {
    const current = context;
    context = null;
    await current.release();
  }
  return modelInfo();
}

window.local3bModel = { modelInfo, downloadModel, loadModel, complete, unloadModel };
