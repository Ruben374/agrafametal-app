/* ================= FOLHA DE CUSTOS (Excel) =================
   Cria a folha de custos de um registo de manutenção.
   - Se existir "dados/modelo_custos.xlsx", usa esse modelo e só preenche as células
     com nome definido (EMPRESA, MAQUINA, DATA, PRECO_HORA, IVA...).
   - Senão gera a folha por defeito, com fórmulas verdadeiras do Excel
     (os totais são calculados pelo Excel, não aqui).
   Os valores por defeito (preço/hora, IVA...) vêm da tabela config (chaves custo_*). */

import ExcelJS from 'exceljs'
import { existsSync } from 'fs'

// Valores por defeito quando ainda não foram configurados
export const CUSTOS_PADRAO = {
  custo_preco_hora: 25,
  custo_perc_extra: 50, // %
  custo_preco_hora_oficina: 25,
  custo_preco_hora_viagem: 15,
  custo_preco_km: 0.4,
  custo_perc_urgencia: 0, // %
  custo_iva: 23 // %
}

// Lê os valores configurados (texto na BD) e devolve números
export function lerValoresCustos(lerConfig) {
  const valores = {}
  for (const [chave, padrao] of Object.entries(CUSTOS_PADRAO)) {
    const n = Number(String(lerConfig(chave) ?? '').replace(',', '.'))
    valores[chave] = lerConfig(chave) != null && Number.isFinite(n) ? n : padrao
  }
  return valores
}

const EURO = '#,##0.00 "€";-#,##0.00 "€";"–"'
const PERC = '0%'
const COR_ENTRADA = 'FFFFF8C5' // amarelo claro: células para preencher
const COR_TITULO = 'FF244262' // brand-700
const LINHAS_PECAS = 10 // linhas de «Peças e materiais» no separador «Preencher»
const COR_SECCAO = 'FFDCE6F0'
const LIMITE_FINO = { style: 'thin', color: { argb: 'FFB8C4D0' } }
const BORDAS = { top: LIMITE_FINO, left: LIMITE_FINO, bottom: LIMITE_FINO, right: LIMITE_FINO }
const FOLHA_DADOS = 'Preencher' // separador onde o cliente escreve
const FOLHA_FINAL = 'Folha final' // separador que se imprime (só valores)

// Data "AAAA-MM-DD" -> Date (meio-dia, para não mudar de dia com o fuso horário)
function paraData(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(texto ?? ''))
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)) : null
}

function cabecalhoDados(info) {
  const marcaModelo = [info.marca, info.modelo].filter(Boolean).join(' / ')
  return {
    EMPRESA: info.empresa || '',
    MAQUINA: info.maquina || '',
    NUM_SERIE: info.serial || '',
    MARCA_MODELO: marcaModelo,
    DATA: paraData(info.data),
    TECNICO: info.tecnico || '',
    TIPO: info.tipo || '',
    NUM_REGISTO: info.id,
    TITULO: info.titulo || ''
  }
}

function valoresComNome(v) {
  return {
    PRECO_HORA: v.custo_preco_hora,
    PERC_EXTRA: v.custo_perc_extra / 100,
    PRECO_HORA_OFICINA: v.custo_preco_hora_oficina,
    PRECO_HORA_VIAGEM: v.custo_preco_hora_viagem,
    PRECO_KM: v.custo_preco_km,
    PERC_URGENCIA: v.custo_perc_urgencia / 100,
    IVA: v.custo_iva / 100
  }
}

/* ---------- Modelo do cliente (modelo_custos.xlsx) ---------- */

// "'Custos'!$B$3" -> { folha: 'Custos', celula: 'B3' }
function lerReferencia(ref) {
  const m = /^'?(.+?)'?!\$?([A-Z]+)\$?(\d+)/.exec(String(ref))
  return m ? { folha: m[1].replace(/''/g, "'"), celula: `${m[2]}${m[3]}` } : null
}

async function preencherModelo(caminhoModelo, destino, info, valores) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(caminhoModelo)
  const dados = { ...cabecalhoDados(info), ...valoresComNome(valores) }
  for (const [nome, valor] of Object.entries(dados)) {
    const def = wb.definedNames.getRanges(nome)
    for (const ref of def?.ranges || []) {
      const r = lerReferencia(ref)
      const folha = r && wb.getWorksheet(r.folha)
      if (folha) folha.getCell(r.celula).value = valor ?? null
    }
  }
  await wb.xlsx.writeFile(destino)
}

/* ---------- Folha por defeito ---------- */

async function gerarFolhaPadrao(destino, info, valores, logo, marca) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Agrafametal'
  wb.created = new Date()
  const ws = wb.addWorksheet(FOLHA_DADOS, {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 }
    },
    views: [{ showGridLines: false }]
  })
  ws.columns = [
    { key: 'a', width: 17 }, // Referência
    { key: 'b', width: 42 }, // Descrição
    { key: 'c', width: 11 }, // Quantidade
    { key: 'd', width: 14 }, // Preço unitário
    { key: 'e', width: 10 }, // %
    { key: 'f', width: 16 } // Total
  ]
  const nomes = {} // nome definido -> célula
  const nomear = (nome, celula) => {
    nomes[nome] = celula
    wb.definedNames.add(`'${FOLHA_DADOS}'!$${celula.replace(/(\d+)/, '$$$1')}`, nome)
  }
  const entrada = (celula, valor, formato) => {
    const c = ws.getCell(celula)
    if (valor !== undefined) c.value = valor
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_ENTRADA } }
    c.protection = { locked: false }
    c.border = BORDAS
    if (formato) c.numFmt = formato
    return c
  }
  const formula = (celula, f, formato = EURO) => {
    const c = ws.getCell(celula)
    c.value = { formula: f }
    c.numFmt = formato
    c.border = BORDAS
    return c
  }
  const rotulo = (celula, texto, negrito = false) => {
    const c = ws.getCell(celula)
    c.value = texto
    c.font = { bold: negrito, color: { argb: 'FF334155' } }
    return c
  }
  const seccao = (linha, titulo, colunas) => {
    ws.mergeCells(`A${linha}:F${linha}`)
    const c = ws.getCell(`A${linha}`)
    c.value = titulo
    c.font = { bold: true, color: { argb: COR_TITULO }, size: 12 }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_SECCAO } }
    if (colunas) {
      const l = ws.getRow(linha + 1)
      colunas.forEach((t, i) => {
        const cel = l.getCell(i + 1)
        cel.value = t
        cel.font = { bold: true, size: 9, color: { argb: 'FF64748B' } }
        cel.alignment = { horizontal: i >= 2 ? 'right' : 'left' }
      })
      return linha + 2
    }
    return linha + 1
  }
  const subtotal = (linha, texto, f) => {
    ws.mergeCells(`A${linha}:E${linha}`)
    const c = ws.getCell(`A${linha}`)
    c.value = texto
    c.font = { bold: true }
    c.alignment = { horizontal: 'right' }
    const t = formula(`F${linha}`, f)
    t.font = { bold: true }
    return `F${linha}`
  }

  // Título
  ws.mergeCells('A1:F1')
  const t = ws.getCell('A1')
  t.value = 'FOLHA DE CUSTOS — AGRAFAMETAL, LDA.'
  t.font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } }
  t.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_TITULO } }
  t.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(1).height = 30

  // Cabeçalho do registo (preenchido pela aplicação)
  const cab = cabecalhoDados(info)
  const linhaCab = (linha, r1, n1, r2, n2, unir = true) => {
    rotulo(`A${linha}`, r1, true)
    if (unir) ws.mergeCells(`B${linha}:C${linha}`)
    ws.getCell(`B${linha}`).value = cab[n1]
    nomear(n1, `B${linha}`)
    if (r2) {
      rotulo(`D${linha}`, r2, true)
      ws.mergeCells(`E${linha}:F${linha}`)
      ws.getCell(`E${linha}`).value = cab[n2]
      nomear(n2, `E${linha}`)
    }
  }
  linhaCab(3, 'Empresa', 'EMPRESA', 'Nº registo', 'NUM_REGISTO')
  linhaCab(4, 'Máquina', 'MAQUINA', 'Data', 'DATA')
  linhaCab(5, 'Marca / Modelo', 'MARCA_MODELO', 'Nº série', 'NUM_SERIE')
  linhaCab(6, 'Técnico', 'TECNICO', 'Tipo', 'TIPO')
  rotulo('A7', 'Título', true)
  ws.mergeCells('B7:F7')
  ws.getCell('B7').value = cab.TITULO
  nomear('TITULO', 'B7')
  ws.getCell('E4').numFmt = 'dd/mm/yyyy'
  ws.getCell('E3').alignment = { horizontal: 'left' }
  ws.getCell('E4').alignment = { horizontal: 'left' }
  // estas células ficam livres (o cliente pode corrigir o técnico, o título...)
  for (const c of ['B3', 'E3', 'B4', 'E4', 'B5', 'E5', 'B6', 'E6', 'B7']) {
    ws.getCell(c).protection = { locked: false }
  }

  // Aviso no topo: onde preencher e onde imprimir
  ws.mergeCells('A2:F2')
  const aviso = ws.getCell('A2')
  aviso.value = 'Preencha as células a amarelo. Para imprimir, use o separador «Folha final».'
  aviso.font = { italic: true, size: 9, color: { argb: 'FF854F0B' } }

  // Linhas que passam para a folha final: { quant, desig, unid, total, horas, ativo } (fórmulas)
  const itens = []
  const P = (c) => `${FOLHA_DADOS}!${c}`
  const item = (o) => itens.push({ horas: '""', ativo: `N(${o.total})<>0`, ...o })

  const COLS = ['', 'Descrição', 'Quantidade', 'Preço unit.', '%', 'Total']
  let l = 9

  // 1. Mão de obra
  l = seccao(l, '1. Mão de obra', COLS)
  const moNormal = l
  ws.getCell(`B${l}`).value = 'Horas normais'
  entrada(`C${l}`, null, '0.0')
  entrada(`D${l}`, valores.custo_preco_hora, EURO)
  nomear('PRECO_HORA', `D${l}`)
  formula(`F${l}`, `C${l}*D${l}`)
  item({
    quant: P(`C${l}`),
    desig: '"Mão de obra – horas normais"',
    unid: P(`D${l}`),
    total: P(`F${l}`),
    horas: P(`C${l}`)
  })
  l++
  const moExtra = l
  ws.getCell(`B${l}`).value = 'Horas extra'
  entrada(`C${l}`, null, '0.0')
  formula(`D${l}`, `D${moNormal}`)
  entrada(`E${l}`, valores.custo_perc_extra / 100, PERC)
  nomear('PERC_EXTRA', `E${l}`)
  formula(`F${l}`, `C${l}*D${l}*(1+E${l})`)
  item({
    quant: P(`C${l}`),
    desig: `"Mão de obra – horas extra (+"&TEXT(${P(`E${l}`)},"0%")&")"`,
    unid: `${P(`D${l}`)}*(1+${P(`E${l}`)})`,
    total: P(`F${l}`),
    horas: P(`C${l}`)
  })
  l++
  const totMO = subtotal(l, 'Subtotal mão de obra', `SUM(F${moNormal}:F${moExtra})`)
  l += 2

  // 2. Trabalho em oficina
  l = seccao(l, '2. Trabalho em oficina', COLS)
  const of1 = l
  ws.getCell(`B${l}`).value = 'Horas de trabalho em oficina'
  entrada(`C${l}`, null, '0.0')
  entrada(`D${l}`, valores.custo_preco_hora_oficina, EURO)
  nomear('PRECO_HORA_OFICINA', `D${l}`)
  formula(`F${l}`, `C${l}*D${l}`)
  item({
    quant: P(`C${l}`),
    desig: '"Trabalho em oficina"',
    unid: P(`D${l}`),
    total: P(`F${l}`),
    horas: P(`C${l}`)
  })
  l++
  const totOficina = subtotal(l, 'Subtotal oficina', `F${of1}`)
  l += 2

  // 3. Deslocação
  l = seccao(l, '3. Deslocação', COLS)
  const d1 = l
  ws.getCell(`B${l}`).value = 'Quilómetros (ida e volta)'
  entrada(`C${l}`, null, '0')
  entrada(`D${l}`, valores.custo_preco_km, '#,##0.00 "€"')
  nomear('PRECO_KM', `D${l}`)
  formula(`F${l}`, `C${l}*D${l}`)
  item({
    quant: P(`C${l}`),
    desig: '"Deslocação – km (ida e volta)"',
    unid: P(`D${l}`),
    total: P(`F${l}`)
  })
  l++
  ws.getCell(`B${l}`).value = 'Tempo de viagem (horas)'
  entrada(`C${l}`, null, '0.0')
  entrada(`D${l}`, valores.custo_preco_hora_viagem, EURO)
  nomear('PRECO_HORA_VIAGEM', `D${l}`)
  formula(`F${l}`, `C${l}*D${l}`)
  item({
    quant: P(`C${l}`),
    desig: '"Deslocação – tempo de viagem"',
    unid: P(`D${l}`),
    total: P(`F${l}`),
    horas: P(`C${l}`)
  })
  l++
  ws.getCell(`B${l}`).value = 'Portagens / estacionamento'
  entrada(`F${l}`, null, EURO)
  item({ quant: '1', desig: '"Portagens / estacionamento"', unid: P(`F${l}`), total: P(`F${l}`) })
  const d3 = l
  l++
  const totDesl = subtotal(l, 'Subtotal deslocação', `SUM(F${d1}:F${d3})`)
  l += 2

  // 4. Peças e materiais (10 linhas)
  l = seccao(l, '4. Peças e materiais', [
    'Referência',
    'Descrição',
    'Qtd',
    'Preço unit.',
    '',
    'Total'
  ])
  const p1 = l
  for (let i = 0; i < LINHAS_PECAS; i++, l++) {
    entrada(`A${l}`)
    entrada(`B${l}`)
    entrada(`C${l}`, null, '0.##')
    entrada(`D${l}`, null, EURO)
    formula(`F${l}`, `C${l}*D${l}`)
    const desig = `TRIM(${P(`A${l}`)}&" "&${P(`B${l}`)})`
    item({
      quant: P(`C${l}`),
      desig,
      unid: P(`D${l}`),
      total: P(`F${l}`),
      ativo: `OR(N(${P(`F${l}`)})<>0,LEN(${desig})>0)`
    })
  }
  const totPecas = subtotal(l, 'Subtotal peças e materiais', `SUM(F${p1}:F${l - 1})`)
  l += 2

  // 5. Outros custos (5 linhas)
  l = seccao(l, '5. Outros custos', ['', 'Descrição', '', '', '', 'Valor'])
  const o1 = l
  for (let i = 0; i < 5; i++, l++) {
    ws.mergeCells(`B${l}:E${l}`)
    entrada(`B${l}`)
    entrada(`F${l}`, null, EURO)
    item({ quant: '1', desig: P(`B${l}`), unid: P(`F${l}`), total: P(`F${l}`) })
  }
  const totOutros = subtotal(l, 'Subtotal outros custos', `SUM(F${o1}:F${l - 1})`)
  l += 2

  // 6. Resumo
  l = seccao(l, '6. Resumo', null)
  const linhaResumo = (texto, f, negrito = false) => {
    ws.mergeCells(`A${l}:D${l}`)
    rotulo(`A${l}`, texto, negrito)
    const c = formula(`F${l}`, f)
    if (negrito) c.font = { bold: true }
    return `F${l++}`
  }
  const rMO = linhaResumo('Mão de obra', totMO)
  const rOf = linhaResumo('Trabalho em oficina', totOficina)
  linhaResumo('Deslocação', totDesl)
  linhaResumo('Peças e materiais', totPecas)
  const rOutros = linhaResumo('Outros custos', totOutros)

  // Taxa de urgência: aplica-se sobre a mão de obra (incluindo oficina) se a célula disser "Sim"
  ws.mergeCells(`A${l}:B${l}`)
  rotulo(`A${l}`, 'Taxa de urgência (aplica-se?)')
  const celSim = entrada(`C${l}`, 'Não')
  celSim.alignment = { horizontal: 'center' }
  celSim.dataValidation = {
    type: 'list',
    allowBlank: false,
    formulae: ['"Sim,Não"'],
    showErrorMessage: true,
    errorTitle: 'Valor inválido',
    error: 'Escolha Sim ou Não.'
  }
  entrada(`E${l}`, valores.custo_perc_urgencia / 100, PERC)
  nomear('PERC_URGENCIA', `E${l}`)
  formula(`F${l}`, `IF(C${l}="Sim",(${rMO}+${rOf})*E${l},0)`)
  item({
    quant: '1',
    desig: `"Taxa de urgência ("&TEXT(${P(`E${l}`)},"0%")&")"`,
    unid: P(`F${l}`),
    total: P(`F${l}`)
  })
  const rUrg = `F${l++}`

  const rSub = linhaResumo('Subtotal', `SUM(${rMO}:${rOutros})+${rUrg}`, true)

  ws.mergeCells(`A${l}:D${l}`)
  rotulo(`A${l}`, 'Desconto')
  entrada(`E${l}`, 0, PERC)
  formula(`F${l}`, `-${rSub}*E${l}`)
  const rDesc = `F${l}`
  const celDescPerc = `E${l++}`

  const rBase = linhaResumo('Base tributável', `${rSub}+${rDesc}`, true)

  ws.mergeCells(`A${l}:D${l}`)
  rotulo(`A${l}`, 'IVA')
  entrada(`E${l}`, valores.custo_iva / 100, PERC)
  nomear('IVA', `E${l}`)
  formula(`F${l}`, `${rBase}*E${l}`)
  const celIva = `E${l}`
  const rIva = `F${l++}`

  ws.mergeCells(`A${l}:E${l}`)
  const tt = ws.getCell(`A${l}`)
  tt.value = 'TOTAL'
  tt.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } }
  tt.alignment = { horizontal: 'right' }
  tt.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_TITULO } }
  const tv = formula(`F${l}`, `${rBase}+${rIva}`)
  tv.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } }
  tv.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COR_TITULO } }
  ws.getRow(l).height = 22
  l += 2

  const nota = ws.getCell(`A${l}`)
  ws.mergeCells(`A${l}:F${l}`)
  nota.value =
    'As células a amarelo são para preencher. Os totais são calculados automaticamente. ' +
    'Para imprimir use o separador «Folha final», que mostra só os valores preenchidos. ' +
    'A folha está protegida sem senha (Rever › Desproteger folha) para não apagar as fórmulas por engano.'
  nota.font = { italic: true, size: 9, color: { argb: 'FF64748B' } }
  nota.alignment = { wrapText: true }
  ws.getRow(l).height = 28

  ws.headerFooter.oddFooter = '&L&8Agrafametal, Lda.&R&8Página &P de &N'

  // Protege as fórmulas (sem senha: o cliente pode desproteger quando quiser)
  await ws.protect('', {
    selectLockedCells: true,
    selectUnlockedCells: true,
    formatColumns: true,
    formatRows: true
  })
  await construirFolhaFinal(
    wb,
    itens,
    {
      subtotal: P(rSub),
      descontoPerc: P(celDescPerc),
      desconto: P(rDesc),
      ivaPerc: P(celIva),
      iva: P(rIva),
      total: P(tv.address),
      empresa: P('B3'),
      maquina: P('B4'),
      registo: P('E3'),
      data: P('E4')
    },
    logo,
    marca
  )
  await wb.xlsx.writeFile(destino)
  return nomes
}

/* ---------- Folha final (para imprimir) ----------
   Igual à folha em papel da Agrafametal: Quant. | Designação | Unid. | Total | Horas.
   Só mostra as linhas preenchidas no separador «Preencher», sem espaços pelo meio.
   Como funciona: o separador escondido «Linhas» junta todas as linhas possíveis e numera
   (1, 2, 3...) só as preenchidas; a folha final vai buscar a linha 1, 2, 3... com INDEX/MATCH
   (funciona em qualquer versão do Excel, sem fórmulas de matriz). */
const LINHAS_FOLHA = 22

async function construirFolhaFinal(wb, itens, ref, logo, marca) {
  // 1) Separador escondido com todas as linhas possíveis
  const li = wb.addWorksheet('Linhas', { state: 'hidden' })
  li.addRow(['nº', 'usa', 'quant', 'designação', 'unid', 'total', 'horas'])
  itens.forEach((it, i) => {
    const r = i + 2
    li.getCell(`B${r}`).value = { formula: `IF(${it.ativo},1,0)` }
    li.getCell(`A${r}`).value = { formula: `IF(B${r}=1,SUM(B$2:B${r}),"")` }
    li.getCell(`C${r}`).value = { formula: it.quant }
    li.getCell(`D${r}`).value = { formula: it.desig }
    li.getCell(`E${r}`).value = { formula: it.unid }
    li.getCell(`F${r}`).value = { formula: it.total }
    li.getCell(`G${r}`).value = { formula: it.horas }
  })
  const ult = itens.length + 1
  const buscar = (col, n) =>
    `IFERROR(INDEX(Linhas!$${col}$2:$${col}$${ult},MATCH(${n},Linhas!$A$2:$A$${ult},0)),"")`

  // 2) Folha final
  const ws = wb.addWorksheet(FOLHA_FINAL, {
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1,
      margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }
    },
    views: [{ showGridLines: false }]
  })
  ws.columns = [{ width: 9 }, { width: 52 }, { width: 13 }, { width: 14 }, { width: 9 }]
  const AZUL = 'FF1F2A44'
  const LINHA = { style: 'thin', color: { argb: 'FF5B6B8C' } }
  const val = (c, f, numFmt) => {
    const cel = ws.getCell(c)
    cel.value = { formula: f }
    if (numFmt) cel.numFmt = numFmt
    return cel
  }

  // Cabeçalho (como no papel): linha 1 = logótipos, linha 2 = nome, linha 3 = NIF
  const temLogo = !!(logo && existsSync(logo))
  const L0 = temLogo ? 1 : 0 // desloca o resto da folha uma linha para baixo quando há logótipos
  if (temLogo) {
    ws.mergeCells('A1:E1')
    ws.getRow(1).height = 88
    ws.getCell('A1').border = { bottom: { style: 'thin', color: { argb: 'FF888888' } } }
    const ext = logo.toLowerCase().endsWith('.png') ? 'png' : 'jpeg'
    const img = wb.addImage({ filename: logo, extension: ext })
    // cabeçalho (lata ao centro, costuras em pé) 770×319 px → 241×100 px, centrado na largura
    // da folha (colunas A–E ≈ 704 px). Posição em EMU (1 px = 9525 EMU), dentro da coluna B:
    // igual no Excel e no LibreOffice
    ws.addImage(img, {
      tl: { nativeCol: 1, nativeColOff: 163 * 9525, nativeRow: 0, nativeRowOff: 8 * 9525 },
      ext: { width: 241, height: 100 }
    })
  }
  const rTit = 1 + L0
  const rNif = 2 + L0
  ws.mergeCells(`A${rTit}:E${rTit}`)
  const tit = ws.getCell(`A${rTit}`)
  tit.value = 'Agrafametal, Lda.'
  tit.font = { bold: true, size: 22, color: { argb: 'FF000000' } }
  tit.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(rTit).height = 36
  ws.mergeCells(`A${rNif}:E${rNif}`)
  const nif = ws.getCell(`A${rNif}`)
  nif.value = 'NIF 514 304 197 — Serviços Reparação e Manutenção Preventiva'
  nif.font = { size: 11 }
  nif.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE3E8' } }
  nif.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(rNif).height = 20

  // Dados do registo
  const dado = (linha, rotA, fA, rotB, fB, fmtB) => {
    ws.getCell(`A${linha}`).value = rotA
    ws.getCell(`A${linha}`).font = { bold: true, size: 9 }
    val(`B${linha}`, `${fA}&""`).font = { size: 10 }
    ws.getCell(`C${linha}`).value = rotB
    ws.getCell(`C${linha}`).font = { bold: true, size: 9 }
    ws.getCell(`C${linha}`).alignment = { horizontal: 'right' }
    ws.mergeCells(`D${linha}:E${linha}`)
    const c = val(`D${linha}`, fB, fmtB)
    c.font = { size: 10 }
    c.alignment = { horizontal: 'left' }
  }
  dado(4 + L0, 'Cliente', ref.empresa, 'Data', `IF(${ref.data}="","",${ref.data})`, 'dd/mm/yyyy')
  dado(5 + L0, 'Máquina', ref.maquina, 'Nº registo', `${ref.registo}&""`)

  // Cabeçalho da tabela
  const lCab = 7 + L0
  ;['Quant.', 'Designação', 'Unid.', 'Total', 'Horas'].forEach((t, i) => {
    const c = ws.getRow(lCab).getCell(i + 1)
    c.value = t
    c.font = { bold: true, color: { argb: AZUL } }
    c.alignment = { horizontal: i === 1 ? 'left' : 'center' }
    c.border = { top: LINHA, bottom: LINHA, left: LINHA, right: LINHA }
  })
  ws.getRow(lCab).height = 20

  // Linhas (só as preenchidas, por ordem)
  const l1 = lCab + 1
  for (let n = 1; n <= LINHAS_FOLHA; n++) {
    const r = lCab + n
    val(`A${r}`, buscar('C', n), '#,##0.##;-#,##0.##;""').alignment = { horizontal: 'center' }
    val(`B${r}`, buscar('D', n))
    val(`C${r}`, buscar('E', n), EURO)
    val(`D${r}`, buscar('F', n), EURO)
    val(`E${r}`, buscar('G', n), '0.0;-0.0;""').alignment = { horizontal: 'center' }
    for (let col = 1; col <= 5; col++) {
      ws.getRow(r).getCell(col).border = {
        left: LINHA,
        right: LINHA,
        bottom: n === LINHAS_FOLHA ? LINHA : undefined
      }
    }
    ws.getRow(r).height = 18
  }
  const lUlt = lCab + LINHAS_FOLHA

  // Marca de água: costura grande e muito clara por trás da tabela (imagem PNG semitransparente,
  // ~10% de opacidade, por isso o texto lê-se bem). Vai na impressão, ao contrário do fundo de folha do Excel.
  if (marca && existsSync(marca)) {
    const imgMarca = wb.addImage({ filename: marca, extension: 'png' })
    // 570×897 px → 318×500 px, centrada na largura (colunas A–E ≈ 704 px) e na zona das linhas
    ws.addImage(imgMarca, {
      tl: { nativeCol: 1, nativeColOff: 177 * 9525, nativeRow: lCab, nativeRowOff: 4 * 9525 },
      ext: { width: 318, height: 500 }
    })
  }

  // Totais
  let t = lUlt + 1
  const linhaTotal = (texto, f, destaque = false) => {
    ws.mergeCells(`A${t}:C${t}`)
    const r = ws.getCell(`A${t}`)
    r.value = typeof texto === 'string' ? texto : { formula: texto.formula }
    r.alignment = { horizontal: 'right' }
    r.font = { bold: destaque, size: destaque ? 12 : 10 }
    const v = val(`D${t}`, f, EURO)
    v.font = { bold: destaque, size: destaque ? 12 : 10 }
    v.border = { left: LINHA, right: LINHA, bottom: LINHA }
    if (destaque) {
      v.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE3E8' } }
      ws.getRow(t).height = 22
    }
    t++
  }
  linhaTotal('Subtotal', ref.subtotal)
  linhaTotal({ formula: `"Desconto ("&TEXT(${ref.descontoPerc},"0%")&")"` }, ref.desconto)
  linhaTotal({ formula: `"IVA ("&TEXT(${ref.ivaPerc},"0%")&")"` }, ref.iva)
  linhaTotal('TOTAL', ref.total, true)
  // Total de horas, na coluna Horas, ao lado do subtotal
  const th = val(`E${lUlt + 1}`, `SUM(E${l1}:E${lUlt})`, '0.0;-0.0;""')
  th.font = { bold: true }
  th.alignment = { horizontal: 'center' }
  th.border = { left: LINHA, right: LINHA, bottom: LINHA }

  // Rodapé (moradas, como no papel)
  let r = t + 1
  const texto = (c, v, opt = {}) => {
    const cel = ws.getCell(c)
    cel.value = v
    cel.font = { bold: true, italic: true, size: opt.size || 11 }
    return cel
  }
  texto(`A${r}`, 'Morada:', { size: 12 })
  texto(`C${r}`, 'Oficina:', { size: 12 })
  r++
  texto(`A${r}`, 'Rua Novos Mares, 28')
  texto(`C${r}`, 'Travessa D. Duarte, 4')
  r++
  texto(`A${r}`, '3830-660 Gafanha da Nazaré')
  texto(`C${r}`, '3830-743 Gafanha da Nazaré')
  r++
  texto(`A${r}`, 'Telem. 962 303 861 – 935 990 243')
  r += 2
  ws.mergeCells(`A${r}:E${r}`)
  const nota = ws.getCell(`A${r}`)
  nota.value =
    'Todas as Máquinas, independentemente do tipo ou fabricante, têm peças de desgaste que é necessário ' +
    'substituir regularmente, para manter um bom nível de fiabilidade e eficiência energética do equipamento, ' +
    'minimizando assim os custos de manutenção.'
  nota.font = { italic: true, size: 8.5 }
  nota.alignment = { wrapText: true, vertical: 'top' }
  ws.getRow(r).height = 34

  // Letra igual à do papel (Arial) em toda a folha
  ws.eachRow({ includeEmpty: true }, (row) =>
    row.eachCell({ includeEmpty: true }, (c) => {
      c.font = { ...(c.font || {}), name: 'Arial' }
    })
  )

  ws.pageSetup.printArea = `A1:E${r}`
  await ws.protect('', { selectLockedCells: true, selectUnlockedCells: true })
}

/* info = { id, empresa, maquina, marca, modelo, serial, data, tecnico, tipo, titulo } */
export async function criarFolhaCustos({ destino, modelo, info, valores, logo, marca }) {
  if (modelo && existsSync(modelo)) {
    await preencherModelo(modelo, destino, info, valores)
    return { usouModelo: true }
  }
  await gerarFolhaPadrao(destino, info, valores, logo, marca)
  return { usouModelo: false }
}
