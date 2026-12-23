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
if (videosUrl) {
  try {
    const videos = await readStandVideos(videosUrl);
    if (videos) {
      console.log('Ролики стенда:', await uploadStandVideos(storage, videosUrl, videos));
    }
  } catch (error) {
    // Журнал запуска открыт всем: только текст ошибки, без полей запроса к хранилищу.
    console.error(`Ролики стенда: ${error instanceof Error ? error.message : 'ошибка'}`);
    process.exit(1);
  }
}
