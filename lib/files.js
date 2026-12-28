// Хранение на сервере: JSON-файлы и фото в папке data.
import fs from 'node:fs';
import path from 'node:path';

export function fileDisk(dir) {
  const photoDir = path.join(dir, 'photos');
  fs.mkdirSync(photoDir, { recursive: true });
  const fileOf = (name) => path.join(dir, `${name}.json`);
  return {
    photoDir,
    load: (name) => (fs.existsSync(fileOf(name)) ? JSON.parse(fs.readFileSync(fileOf(name), 'utf8')) : null),
    // Пишем во временный файл и переименовываем: при сбое старый файл останется целым.
    save(name, data) {
      fs.writeFileSync(`${fileOf(name)}.tmp`, JSON.stringify(data, null, 2));
      fs.renameSync(`${fileOf(name)}.tmp`, fileOf(name));
    },
    savePhoto(name, bytes) {
      fs.writeFileSync(path.join(photoDir, name), bytes);
      return `/photos/${name}`;
    },
  };
}
