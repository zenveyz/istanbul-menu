// Хранение на сервере: JSON-файлы и фото. У каждого ресторана своя папка.
import fs from 'node:fs';
import path from 'node:path';

export const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);

/** Пишем во временный файл и переименовываем: при сбое старый файл останется целым. */
export function writeJson(file, data) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

export function fileDisk(dir) {
  const photoDir = path.join(dir, 'photos');
  fs.mkdirSync(photoDir, { recursive: true });
  const fileOf = (name) => path.join(dir, `${name}.json`);
  return {
    photoDir,
    load: (name) => readJson(fileOf(name)),
    save: (name, data) => writeJson(fileOf(name), data),
    savePhoto(name, bytes) {
      fs.writeFileSync(path.join(photoDir, name), bytes);
      return `photos/${name}`;
    },
  };
}
