import { loadStandVideosUrl, loadStorageConfig } from '../config';
import { readStandVideos, uploadStandVideos } from '../stand-videos';
import { createS3Storage, explainStorageError } from '../storage';

// Создать корзину файлов, если её нет (локально, в CI и в docker-compose).
const config = loadStorageConfig();
const storage = createS3Storage(config);
try {
  await storage.ensureBucket();
} catch (error) {
  console.error(explainStorageError(error, config.S3_BUCKET));
  process.exit(1);
}
console.log(`Корзина «${config.S3_BUCKET}» готова.`);

// Готовые ролики — только в «Migrate test» тестового стенда и только пока есть выпуск с ними (п. О-231).
const videosUrl = loadStandVideosUrl();
const videos = videosUrl ? await readStandVideos(videosUrl) : null;
if (videosUrl && videos) {
  console.log('Ролики стенда:', await uploadStandVideos(storage, videosUrl, videos));
}
