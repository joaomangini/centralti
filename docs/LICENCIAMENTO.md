# Licenciamento do CentralTI

Modelo: **assinatura (com validade)**, **amarrada à máquina**, com **revogação online**.

## Visão geral

- Cada licença é um _token_ assinado com a sua **chave privada** (Ed25519).
- O app traz só a **chave pública** e apenas _verifica_ — ninguém consegue forjar
  uma licença nem esticar a validade sem a sua chave privada.
- O token contém: cliente, ID da máquina, plano, data de emissão e de expiração.
- Verificação **offline** (assinatura + máquina + validade) funciona sem internet.
- Como os clientes têm internet, há uma **lista de revogação** online para
  bloquear na hora um inadimplente.

## Arquivos

| Arquivo                 | O que é                                      | Versionar?                |
| ----------------------- | -------------------------------------------- | ------------------------- |
| `src/main/license.js`   | Verificação no app (tem a chave **pública**) | Sim                       |
| `tools/genkeys.js`      | Gera o par de chaves (1x)                    | Sim                       |
| `tools/keygen.js`       | Emite licença por cliente                    | Sim                       |
| `tools/private-key.pem` | Sua chave **privada**                        | **NUNCA** (no .gitignore) |

## Passo a passo

### 1. Uma vez (já feito)

```
node tools/genkeys.js
```

Gera `tools/private-key.pem` (guarde com segurança, faça backup) e imprime a chave
pública, que já está colada em `src/main/license.js`.

> Se rodar de novo com `--force`, a chave muda e **todas as licenças já emitidas
> param de funcionar**. Só faça isso se a privada vazar.

### 2. Quando um cliente compra

1. O cliente abre o app → tela **Ativar licença** → te envia o **ID da máquina**.
2. Você emite a licença:
   ```
   node tools/keygen.js --machine ID-DO-CLIENTE --name "Hospital X" --days 365
   ```
3. Envie o **TOKEN** impresso. O cliente cola na tela e ativa.

### 3. Renovação

É só emitir um novo token com mais dias e o cliente colar de novo. Quando o token
antigo expira, o app bloqueia sozinho e pede a nova chave.

### 4. Bloquear na hora (inadimplência)

1. Crie um JSON público (ex.: arquivo _raw_ no GitHub ou um Gist):
   ```json
   {
     "revoked": ["ID-DA-MAQUINA"],
     "messages": { "ID-DA-MAQUINA": "Licença suspensa por falta de pagamento." }
   }
   ```
2. Cole a URL desse JSON em `REVOCATION_URL` no topo de `src/main/license.js` e
   reconstrua o instalador.
3. Para bloquear um cliente, adicione o ID dele na lista. O app revalida no boot e
   a cada 6 horas — na próxima checagem com internet, ele bloqueia.

## Limites (seja honesto consigo)

- App desktop **offline pode ser pirateado** por alguém muito técnico (basta editar
  o programa). Este esquema impede cópia casual e dá controle de cobrança — é o
  suficiente para o mercado de clientes não-técnicos.
- A revogação depende de internet. Sem internet, vale a expiração do token.
- Faça **backup da `private-key.pem`**. Se perdê-la, não consegue emitir nem renovar
  licenças (teria que gerar chave nova e reativar todos os clientes).
