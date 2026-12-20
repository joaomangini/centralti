# CentralTI em Docker (demo)

Uma **demonstração reproduzível** do CentralTI: o servidor web do app rodando num
container Linux, com **dados fictícios**. O CentralTI de verdade continua sendo o
app Windows, que monitora a rede do hospital. Este container **não monitora
nada real** e **não toca** em `C:\ProgramData\CentralTI`.

## Subir

Pré-requisito: Docker com Compose.

```bash
cp .env.example .env
# edite .env e preencha CENTRALTI_DEMO_PASSWORD (8+ caracteres, descartável)
docker compose up -d --build
```

Abra <http://127.0.0.1:8080> e entre com o usuário `demo` e a senha que você pôs
no `.env`. A porta só escuta em `127.0.0.1`: outra máquina da rede não alcança.

```bash
docker compose ps          # estado e healthcheck
docker compose logs -f     # log do servidor
```

## Derrubar

```bash
docker compose down        # para e remove o container; os dados da demo ficam no volume
docker compose down -v     # idem, e APAGA o volume (a próxima subida recria os dados fictícios)
```

## Dados de exemplo

Na primeira subida, se `centralti-data.json` não existir no volume, o
`docker/seed.js` cria: 12 máquinas, 4 impressoras, toners, 13 meses de contadores
e chamados. Tudo inventado, com endereços das faixas de documentação
(`192.0.2.0/24` e `198.51.100.0/24`), que não existem em rede real. Reiniciar o
container **não** recria nem sobrescreve nada; para recomeçar, use `down -v`.

O monitoramento é **simulado**: CPU, memória e disco variam sozinhos, e uma
máquina aparece desligada de propósito. Nenhum ping, WMI ou SNMP sai do container.

## O que a demo não faz (limites no Linux)

| Recurso do app Windows                  | Na demo                                     |
| --------------------------------------- | ------------------------------------------- |
| Telemetria real (WMI/PowerShell)        | Não: o monitor é simulado                   |
| Ping/ICMP e sondas reais                | Não: nada sai do container                  |
| Ações remotas (reiniciar, desligar...)  | Não: respondem "indisponível na demo"       |
| Importação do Active Directory          | Não: depende do ADSI/PowerShell do Windows  |
| Tela remota (VNC) e Wake-on-LAN         | Não: respondem "indisponível na demo"       |
| WhatsApp, auto-update, janelas, bandeja | Não: são do app desktop                     |
| Cifra de senhas VNC (DPAPI)             | Não se aplica: a demo não guarda senhas VNC |
| Inventário, relatórios, chamados, web   | **Sim**: o mesmo código do app              |

## Segurança e isolamento

- Os dados ficam num **volume nomeado** (`centralti-demo-data`, em `/data`). Não há
  bind mount de pasta do host.
- O `docker/server.js` recusa subir se `CENTRALTI_DATA` apontar para `ProgramData`.
- A senha do login vem só do `.env` (variável `CENTRALTI_DEMO_PASSWORD`); não há
  senha padrão, e o compose não sobe sem ela.
- **Não faça commit do `.env`.** O `.gitignore` do projeto ainda não o lista:
  adicione a linha `.env` antes de criar o seu.
- O container roda como usuário `node` (não-root), com sistema de arquivos
  somente leitura (exceto `/data` e `/tmp`) e sem capabilities.

## Variáveis (`.env`)

| Variável                  | Padrão | Função                                                      |
| ------------------------- | ------ | ----------------------------------------------------------- |
| `CENTRALTI_DEMO_PASSWORD` | —      | **Obrigatória.** Senha do login da demo                     |
| `CENTRALTI_DEMO_USER`     | `demo` | Usuário do login                                            |
| `CENTRALTI_HOST_PORT`     | `8080` | Porta no seu computador (sempre em `127.0.0.1`)             |
| `CENTRALTI_WEB_ALLOW`     | vazio  | IPs/CIDR que podem abrir o login; vazio = só redes privadas |
| `CENTRALTI_LOG_LEVEL`     | `info` | `debug`, `info`, `warn` ou `error`                          |
