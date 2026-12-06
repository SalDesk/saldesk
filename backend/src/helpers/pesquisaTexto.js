/* Filtro .or() do PostgREST para pesquisar texto livre em varias colunas.
   O .or() recebe uma string crua: uma virgula, parentese ou ponto escrito pelo utilizador
   partia o filtro (erro 500). Com o valor entre aspas, so as aspas e as barras invertidas
   precisam de escape. */
function filtroOrIlike(colunas, texto) {
  const valor = String(texto ?? '').trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return colunas.map((c) => `${c}.ilike."%${valor}%"`).join(',');
}

module.exports = { filtroOrIlike };
