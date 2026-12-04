const express = require('express');
const mysql = require('mysql2/promise');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
// 1. Configuração do Banco de Dados
const conn = mysql.createPool({
  database: 'mydb',
  user: 'root',
  password: '',
  host: 'localhost'
});
// 2. Inicialização e Configuração do Express
const APP = express();
APP.use(express.static('public'));
APP.use(express.json());
APP.use(express.urlencoded({ extended: true }));
APP.set('view engine', 'ejs');
APP.set('views', './views');
// 3. Configurção da Sessão com tempo de expiração de 30 minutos
APP.use(session({
  secret: 'chave_secreta_oficina_2026',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 30 * 60 * 1000 } // 30 minutos
}));
APP.use((req, res, next) => {
  if (req.session && req.session.usuario) {
    res.locals.sessaoRestanteMs = req.session.cookie.expires
      ? Math.max(0, new Date(req.session.cookie.expires).getTime() - Date.now())
      : (req.session.cookie.maxAge || 30 * 60 * 1000);
  } else {
    res.locals.sessaoRestanteMs = null;
  }
  next();
});
// 4. Funções de Criptografia AES-256 para o CPF (LGDP)
const ALGORITHM = 'aes-256-cbc';
const CHAVE = crypto.scryptSync('chave_secreta_oficina_2026', 'salt', 32);

function criptografarCPF(cpf) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, CHAVE, iv);
  let encrypted = cipher.update(cpf, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return iv.toString('hex') + ':' + encrypted;
}
function descriptografarCPF(encryptedCPF) {
  //identificação de undefined para string vazia
  if (!encryptedCPF || typeof encryptedCPF !== 'string' || !encryptedCPF.includes(':')){
    return encryptedCPF || '';
  }

  const [ivHex, encrypted] = encryptedCPF.split(':');
  const iv = Buffer.from(ivHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGORITHM, CHAVE, iv);
  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}
// 5. Middleware para verificar se o usuário está logado
function verificarLogin(req, res, next) {
    if(!req.session.usuario) {
        return res.redirect('/login');
    }
    next();
}
//=======================================
//ROTAS DE AUTENTICAÇÃO E TELA PRINCIAL
//=======================================
APP.get('/login', (req, res) => {
    res.render('login.ejs', { erro: null });
});
APP.post('/login', async (req, res) => {
     const { email, senha } = req.body;

     const [rows] = await conn.query(
        'select * from usuario where email = ?',[email]);

    if (rows.length === 0 || !bcrypt.compareSync(senha,rows[0].senha)){
        return res.render('login.ejs',{erro: 'E-mail ou senha inválidos.',
            sucesso: null});
    }
    req.session.usuario = {
        id: rows[0].id_usuario,
        nome: rows[0].nome
    };
    res.redirect('/');

    });
APP.post('/cadastrar', async (req, res) => {
    const { nome, email, senha } = req.body;

    try {
        const senhaHash = bcrypt.hashSync(senha, 10);
        await conn.query(
            'INSERT INTO usuario (nome, email, senha) VALUES (?, ?, ?)',
            [nome, email, senhaHash]
        );
        res.render('login.ejs', {
            erro: null,
            sucesso: 'Usuário cadastrado com sucesso! Faça login.'
        });
} catch (err) {
        console.log('ERRO NO CADASTRO:', err);
        res.render('login.ejs', {
            erro: 'E-mail já cadastrado ou erro ao salvar.',
            sucesso: null
        });
    }
});

APP.get('/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect('/login');
    });
});

APP.get('/', verificarLogin, (req, res) => {
    res.render('home.ejs', { usuario: req.session.usuario });
});

//=======================================
//ROTAS DE CLIENTES
//=======================================
APP.get('/cliente/lista',verificarLogin, async (req, res) => {
    const busca = req.query.busca || '';
    const cmd = busca
        ? 'SELECT  * FROM CLIENTE WHERE NOME LIKE ? OR EMAIL LIKE ?'
        : 'SELECT  * FROM CLIENTE';
    const params = busca ? [`%${busca}%`, `%${busca}%`] : [];
    const [dados] = await conn.query(cmd, params);
    //descriptofrafar o CPF antes de enviar para a tela
    dados.forEach(cliente => {
        const cpfBanco = cliente.cpf || cliente.CPF;
        cliente.cpf = descriptografarCPF(cpfBanco);
    });
    res.render('clientes/lista.ejs', {dados, busca,usuario: req.session.usuario});
});

APP.get('/cliente/criar', verificarLogin, (req, res) => {
    res.render('clientes/criar.ejs', {usuario: req.session.usuario});
});
APP.post('/cliente/criar', verificarLogin, async (req, res) => {
    const { nome,cpf, telefone, email} = req.body;
    const cpfCriptografado = criptografarCPF(cpf);
    const cmd = 'INSERT INTO CLIENTE (NOME, CPF, TELEFONE, EMAIL) VALUES (?, ?, ?, ?)';
    await conn.query(cmd, [nome, cpfCriptografado, telefone, email]);
    res.redirect('/cliente/lista');
});

APP.get('/cliente/editar/:id', verificarLogin, async (req, res) => {
    const id = req.params.id;
    const [rows] = await conn.query('SELECT * FROM cliente WHERE idCliente = ?', [id]);
    if (rows.length === 0) {
        return res.redirect('/cliente/lista');
    }
    const dado = rows[0];
    dado.cpf = descriptografarCPF(dado.cpf);
    res.render('clientes/editar.ejs', { dado, usuario: req.session.usuario });
});

APP.post('/cliente/editar', verificarLogin, async (req, res) => {
    const { id, nome, cpf, telefone, email } = req.body;
    const cpfCriptografado = criptografarCPF(cpf);
    const cmd = 'UPDATE cliente SET nome = ?, cpf = ?, telefone = ?, email = ? WHERE id_cliente = ?';
    await conn.query(cmd, [nome, cpfCriptografado, telefone, email, id]);

    res.redirect('/cliente/lista');
});

APP.get('/cliente/apagar/:id', verificarLogin, async (req, res) => {
    const id = req.params.id;
    const [rows] = await conn.query('SELECT * FROM cliente WHERE id_cliente = ?', [id]);

    if (rows.length === 0) {
        return res.redirect('/cliente/lista');
    }

    res.render('clientes/apagar.ejs', { dado: rows[0], usuario: req.session.usuario });
});

APP.post('/cliente/apagar', verificarLogin, async (req, res) => {
    const { id } = req.body;
    await conn.query('DELETE FROM cliente WHERE id_cliente = ?', [id]);

    res.redirect('/cliente/lista');
});

//=======================================
//ROTAS DE VEÍCULOS
//=======================================
APP.get('/veiculo/lista', verificarLogin, async(req, res) => {
    const busca = req.query.busca || '';
    const cmd = busca
        ? 'SELECT  * FROM veiculo WHERE modelo LIKE ? OR Placa LIKE ?'
        : 'SELECT  * FROM veiculo';
    const params = busca ? [`%${busca}%`, `%${busca}%`] : [];
    const [dados] = await conn.query(cmd, params);

    res.render('veiculo/listar.ejs', {dados, busca,usuario: req.session.usuario});
});

APP.get('/veiculo/criar', verificarLogin, async (req, res) => {
    const [clientes] = await conn.query('SELECT idCliente, nome FROM cliente');
    res.render('veiculo/criar.ejs', { clientes, usuario: req.session.usuario });
});

APP.post('/veiculo/criar', verificarLogin, async (req, res) => {
    console.log('Dados recebidos do formulário:', req.body);
    const { modelo, marca, placa, ano, idCliente } = req.body;

    if (!idCliente) {
        return res.send('Erro: Nenhum cliente foi selecionado ou o campo name="idCliente" está faltando no HTML.');
    }

    const cmd = 'INSERT INTO veiculo (modelo, marca, placa, ano, idCliente) VALUES (?, ?, ?, ?, ?)';
    await conn.query(cmd, [modelo, marca, placa, ano, idCliente]);
    
    res.redirect('/veiculo/lista');
});

APP.get('/veiculo/editar/:id', verificarLogin, async (req, res) => {
    const id = req.params.id;
    const [rows] = await conn.query('SELECT * FROM veiculo WHERE idVeiculo = ?', [id]);
    if (rows.length === 0) {
        return res.redirect('/veiculo/listar');
    }
    const dado = rows[0];
    
    res.render('veiculo/editar.ejs', {dado, usuario: req.session.usuario });
});

APP.post('/veiculo/editar', verificarLogin, async (req, res) => {
    const { id, modelo ,marca, placa, ano} = req.body;
    const cmd = 'UPDATE veiculo SET modelo = ?, marca = ?, placa = ?, ano = ? WHERE idVeiculo = ?';
    await conn.query(cmd, [modelo, marca, placa, ano, id]);

    res.redirect('veiculo/listar');
});

APP.get('/veiculo/apagar/:id', verificarLogin, async (req, res) => {
    const id = req.params.id;
    const [rows] = await conn.query('SELECT * FROM veiculo WHERE idVeiculo = ?', [id]);

    if (rows.length === 0) {
        return res.redirect('veiculos/listar');
    }

    res.render('veiculo/apagar.ejs', { dado: rows[0], usuario: req.session.usuario });
});

APP.post('/veiculo/apagar', verificarLogin, async (req, res) => {
    const { id } = req.body;
    await conn.query('DELETE FROM veiculo WHERE idVeiculo = ?', [id]);

    res.redirect('veiculos/listar');
});


//=======================================
//ROTAS DE AGENDAMENTOS
//=======================================

APP.get('/agendamento/lista', verificarLogin, async (req, res) => {
    const busca = req.query.busca || '';
    const cmd = busca
        ? 'SELECT  * FROM agendamento WHERE Data LIKE ?'
        : 'SELECT  * FROM agendamento';
    const params = busca ? [`%${busca}%`, `%${busca}%`] : [];
    const [dados] = await conn.query(cmd, params);
    
    res.render('agendamentos/lista.ejs', { dados, usuario: req.session.usuario });
});

APP.get('/agendamento/criar', verificarLogin, async (req, res) => {
    const [veiculos] = await conn.query('SELECT idVeiculo, modelo FROM veiculo');
    res.render('agendamento/criar.ejs', { veiculos, usuario: req.session.usuario });
});

APP.post('/agendamento/criar', verificarLogin, async (req, res) => {
    console.log('Dados recebidos do formulário:', req.body);
    const { data, servico, Veiculo_idVeiculo } = req.body;

    if (!Veiculo_idVeiculo) {
        return res.send('Erro: Nenhum veículo foi selecionado ou o campo name="Veiculo_idVeiculo" está faltando no HTML.');
    }

    const cmd = 'INSERT INTO agendamento (Data, servico, Veiculo_idVeiculo) VALUES (?, ?, ?)';
    await conn.query(cmd, [data, servico, Veiculo_idVeiculo ]);
    
    res.redirect('/agendamento/lista');
});

APP.get('/agendamento/editar/:id', verificarLogin, async (req, res) => {
    const id = req.params.id;
    const [rows] = await conn.query('SELECT * FROM agendamento WHERE idAgendamento = ?', [id]);
    if (rows.length === 0) {
        return res.redirect('/agendamento/lista');
    }
    const dado = rows[0];
    
    res.render('agendamento/editar.ejs', {dado, usuario: req.session.usuario });
});

APP.post('/agendamento/editar', verificarLogin, async (req, res) => {
    const { id, Data, servico} = req.body;
    const cmd = 'UPDATE veiculo SET Data = ?, servico = ? WHERE idAgendamento = ?';
    await conn.query(cmd, [ id, Data, servico]);

    res.redirect('agendamento/listar');
});

APP.get('/agendamento/apagar/:id', verificarLogin, async (req, res) => {
    const id = req.params.id;
    const [rows] = await conn.query('SELECT * FROM veiculo WHERE idAgendamento = ?', [id]);

    if (rows.length === 0) {
        return res.redirect('agendamento/listar');
    }

    res.render('agendamento/apagar.ejs', { dado: rows[0], usuario: req.session.usuario });
});

APP.post('/agendamento/apagar', verificarLogin, async (req, res) => {
    const { id } = req.body;
    await conn.query('DELETE FROM veiculo WHERE idAgendamento = ?', [id]);

    res.redirect('agendamento/listar');
});
//=======================================
//INICIALIZAÇÃO DO SERVIDOR
//=======================================
APP.listen(3000, () => {
    console.log('Servidor rodando em http://localhost:3000');
});

APP.get('/', verificarLogin, (req, res) => {
    res.render('home.ejs', { usuario: req.session.usuario });
});
