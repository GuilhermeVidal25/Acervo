<p align="center"><img src="docs/icone.png" width="120" alt="Ícone do Acervo"></p>

<h1 align="center">Acervo</h1>

<p align="center">Seu segundo cérebro no Mac: notas, planilhas e um mapa das suas ideias, em arquivos que são seus.</p>

---

O Acervo é um app de código aberto para macOS, com interface minimalista, para escrever, organizar projetos e ligar uma ideia à outra. Ele funciona sem internet, não pede conta e guarda tudo em arquivos comuns (`.md` e `.csv`) no seu computador.

![Editor com o grafo local](docs/editor.png)

## O que ele faz

### Notas
- Títulos, fontes, negrito, itálico, sublinhado, tachado e links
- Listas, tarefas com caixa de marcar, tabelas, citações, código e divisores
- Imagens: cole, arraste ou use o botão **Imagem**
- Digite `/` para inserir blocos, como no Notion
- Exportação em **PDF** e **Markdown**

### Ditado por voz
- Clique em **Ditar** (ou ⇧⌘D), fale e veja o texto aparecer na hora
- Português (Brasil), inglês e espanhol
- A transcrição é feita no próprio Mac, com o reconhecimento de fala da Apple
- Precisa do **macOS 26 ou mais novo**. Na primeira vez em cada idioma, o macOS pode baixar o modelo de voz

### Segundo cérebro
- Ligue notas digitando `[[nome da nota]]`
- Marque assuntos com `#tags`
- Organize por **projetos** e busque em tudo de uma vez
- **Grafo geral** (todas as notas) e **grafo local** (as vizinhas da nota aberta), com cores por projeto ou por tag
- Pontos maiores são as notas centrais; pontos soltos são notas sem nenhuma ligação

![Grafo das notas](docs/grafo.png)

### Planilhas
- Fórmulas com `SOMA`, `MÉDIA`, `MIN`, `MAX` e `CONTAR`
- Copiar e colar, inclusive do Excel
- Salvas em `.csv`, que abre no Excel e no Numbers

### Inteligência artificial (opcional)
Uma ponte local (MCP) deixa o Claude consultar suas notas e usá-las como contexto dos seus projetos.

## Requisitos

- Um Mac com **macOS 13 (Ventura) ou mais novo** (o ditado por voz precisa do macOS 26)
- As ferramentas de linha de comando da Apple (gratuitas)

Para Windows e Linux há uma [versão beta](#windows-e-linux-beta). Não há versão para iPhone ou iPad. A interface está em português.

## Como instalar

Ainda não há um arquivo pronto para baixar e abrir: o app é montado no seu próprio Mac. São três passos e não é preciso saber programar.

**1. Instale as ferramentas da Apple.** Abra o app **Terminal** (aperte ⌘ + espaço e digite "Terminal"), cole o comando abaixo e aperte Enter. Siga a janela que aparecer. Se ele disser que já estão instaladas, siga em frente.

```bash
xcode-select --install
```

**2. Baixe o projeto.** Nesta página do GitHub, clique no botão verde **Code** e em **Download ZIP**. Depois abra o arquivo baixado para descompactar.

Se você usa Git, pode clonar no lugar de baixar o ZIP:

```bash
git clone https://github.com/GuilhermeVidal25/Acervo.git
```

**3. Instale.** No Terminal, digite `cd ` (com um espaço no fim), arraste a pasta descompactada para a janela do Terminal e aperte Enter. Então rode:

```bash
bash install.sh
```

Pronto: o **Acervo** aparece na pasta `Aplicativos` da sua conta (`~/Applications`). Você pode arrastá-lo para o Dock.

### Atualizar

Feche o Acervo, arraste o app antigo para o Lixo, baixe a versão nova e rode `bash install.sh` de novo. Suas notas não são apagadas.

### Desinstalar

Arraste o app para o Lixo. As notas continuam em `Documentos/Acervo` até você apagá-las.

## Windows e Linux (beta)

A versão para Windows e Linux usa o mesmo editor, com notas, planilhas, grafo, PDF e a ponte com o Claude. **Não tem ditado por voz.** Ela passa por testes automáticos, mas ainda é pouco usada em computadores reais: se algo falhar, abra uma *Issue*.

**Baixe o instalador** na [página de Releases](https://github.com/GuilhermeVidal25/Acervo/releases). Lá também estão os avisos que o Windows e o Linux podem mostrar.

Se preferir rodar a partir do código, instale o [Node.js](https://nodejs.org) 22 ou mais novo, baixe o projeto e, no terminal, dentro da pasta dele:

```bash
cd desktop
npm ci
npm start
```

Para gerar o instalador (`.exe` no Windows; `.AppImage` e `.deb` no Linux), rode `npm run dist`. O resultado fica em `desktop/dist`. Os instaladores não têm assinatura digital, então o Windows pode avisar que o editor é desconhecido.

As notas ficam na pasta `Acervo` dentro de Documentos. Nos atalhos abaixo, use **Ctrl** no lugar de ⌘. Para conectar ao Claude, use o menu **Ajuda → Conectar ao Claude**.

## Primeiros passos

1. Na tela inicial, clique em **Criar nova nota**.
2. Escreva um título e o texto. O salvamento é automático.
3. Digite `[[` para ligar a outra nota.
4. Crie um projeto em **+ Projeto** e veja o mapa em **Ver grafo das notas**.

| Atalho | Ação |
| --- | --- |
| ⌘N | Nova nota |
| ⇧⌘D | Ditar |
| ⇧⌘N | Nova planilha |
| ⌘O | Abrir arquivo |
| ⇧⌘F | Buscar |
| ⇧⌘G / ⇧⌘L | Grafo geral / local |
| ⇧⌘E / ⇧⌘M | Exportar PDF / Markdown |

## Onde ficam seus arquivos

| O quê | Onde |
| --- | --- |
| Notas e planilhas | `Documentos/Acervo` (cada projeto é uma subpasta) |
| Imagens | pasta `imagens`, ao lado de cada nota |
| Cópias de segurança de arquivos abertos de fora | `~/Library/Application Support/Acervo/Backups` |

Não há sincronização própria nem coleta de dados.

## Conectar ao Claude (opcional)

Com o [Claude Code](https://claude.com/claude-code) instalado:

```bash
bash install.sh --claude
```

Se o Acervo já estiver instalado, registre só a ponte:

```bash
claude mcp add --scope user acervo -- "$HOME/Library/Application Support/Acervo/acervo-mcp"
```

O Claude passa a listar, buscar e ler o que está em `Documentos/Acervo`, criar notas novas e acrescentar texto ao fim delas. A ponte não apaga nem substitui arquivos.

**Atenção à privacidade:** o que o Claude ler é enviado à Anthropic como parte da conversa. Não guarde senhas nessa pasta.

Para remover: `claude mcp remove --scope user acervo`

## Limitações

- Sem sincronização, colaboração ou comentários
- Imagens não podem ser redimensionadas
- Planilhas não guardam cores, negrito nem largura de coluna
- Ao editar um `.md` criado em outro programa, a formatação pode ser reorganizada

## Para quem quer contribuir

| Arquivo | Conteúdo |
| --- | --- |
| `Sources/main.swift` | Janela, menus, arquivos e exportação (Swift) |
| `Sources/mcp.swift` | Ponte MCP |
| `Sources/voice.swift` e `Resources/voice.js` | Ditado por voz |
| `Resources/app.js` | Editor e tela inicial |
| `Resources/markdown.js` | Conversão entre Markdown e o editor |
| `Resources/sheet.js` | Planilha e fórmulas |
| `Resources/graph.js` | Grafo das notas |
| `build.sh` | Gera o `Acervo.app` |

A versão do Mac não tem dependências externas. A de Windows e Linux (pasta `desktop/`) usa Electron. Para compilar sem instalar, rode `bash build.sh` e abra `build/Acervo.app`. Sugestões e correções são bem-vindas em *Issues* e *Pull requests*.

## Licença

[MIT](LICENSE): use, modifique e distribua à vontade, mantendo o aviso de autoria.
