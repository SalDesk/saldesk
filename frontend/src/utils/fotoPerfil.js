/* Foto de perfil escolhida no computador ou telemovel, pronta a guardar. Mesmos limites do servidor
   (backend/src/helpers/colaborador.js): imagem ate 2 MB. Rejeita com code 'INVALID_PHOTO'. */
const TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_BYTES = 2 * 1024 * 1024;

export function lerFotoPerfil(file) {
  return new Promise((resolve, reject) => {
    const invalida = () => reject(Object.assign(new Error('foto invalida'), { code: 'INVALID_PHOTO' }));
    if (!TIPOS.includes(file.type) || file.size > MAX_BYTES) { invalida(); return; }
    const reader = new FileReader();
    reader.onloadend = () => (reader.result ? resolve(reader.result) : invalida());
    reader.readAsDataURL(file);
  });
}
