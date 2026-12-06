/* Erros da rota /customers: so os do upload do CSV falam de upload; o resto responde com uma mensagem geral. */
jest.mock('../config/supabase', () => ({ supabaseAdmin: {} }));
jest.mock('../middleware/auth', () => jest.fn());
jest.mock('../middleware/requireOperatorOrStaff', () => jest.fn());
jest.mock('../middleware/requirePlanActive', () => jest.fn());
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));

const { erroClientes } = require('../routes/customers');

function chamar(err) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  erroClientes(err, {}, res, jest.fn());
  return res;
}

let errSpy;
beforeEach(() => { errSpy = jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => errSpy.mockRestore());

it('ficheiro grande e formato errado continuam com as mensagens do CSV', () => {
  const grande = chamar(Object.assign(new Error('File too large'), { name: 'MulterError', code: 'LIMIT_FILE_SIZE' }));
  expect(grande.status).toHaveBeenCalledWith(400);
  expect(grande.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'FILE_TOO_LARGE' }));
  const formato = chamar(Object.assign(new Error('Formato invalido. Usa um ficheiro .csv.'), { status: 400 }));
  expect(formato.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_FORMAT' }));
});

it('outros erros do multer falam do upload', () => {
  const r = chamar(Object.assign(new Error('Unexpected field'), { name: 'MulterError', code: 'LIMIT_UNEXPECTED_FILE' }));
  expect(r.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'UPLOAD_ERROR' }));
});

it('um erro da base de dados (ex. na pesquisa) nao diz "Erro no upload" e fica no registo', () => {
  const r = chamar(Object.assign(new Error('failed to parse logic tree'), { code: 'PGRST100' }));
  expect(r.status).toHaveBeenCalledWith(500);
  expect(r.json).toHaveBeenCalledWith({ error: 'Ocorreu um erro. Tente de novo.', code: 'INTERNAL_ERROR' });
  expect(errSpy).toHaveBeenCalled();
});
