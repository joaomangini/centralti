# Guia de configuração das máquinas

Para o CentralTI **monitorar** e **controlar** as máquinas da rede, cada máquina
precisa de alguns ajustes. O ping (status online/offline) costuma funcionar sem
nada, mas a **telemetria** (CPU/RAM/disco), as **ações remotas** e a **tela VNC**
dependem dos itens abaixo.

> Em rede de **domínio**, o mais prático é aplicar tudo por **GPO** (Diretiva de
> Grupo) de uma vez para todas as máquinas, em vez de máquina por máquina.

---

## 1. Liberar o Ping (ICMP)

Para a máquina aparecer como **online**:

```powershell
# Rode como administrador na máquina-alvo
netsh advfirewall firewall add rule name="ICMP Allow" protocol=icmpv4:8,any dir=in action=allow
```

Por GPO: _Configuração do Computador → Políticas → Configurações do Windows →
Segurança → Firewall do Windows → Regras de Entrada_ → permitir
**"Compartilhamento de Arquivos e Impressoras (Solicitação de Eco - ICMPv4-In)"**.

---

## 2. Telemetria (CPU / RAM / disco) — WMI via DCOM

O CentralTI lê CPU/RAM/disco por **WMI sobre DCOM**. Requisitos na máquina-alvo:

**a) A conta que roda o CentralTI precisa ser administradora da máquina remota.**
Numa rede de domínio, use uma conta de admin de domínio. Sem isso, a telemetria
vem como "Telemetria indisponível".

**b) Liberar o firewall para WMI:**

```powershell
# Como administrador na máquina-alvo
netsh advfirewall firewall set rule group="Instrumentação de Gerenciamento do Windows (WMI)" new enable=yes
# (em inglês: group="windows management instrumentation (wmi)")
```

**c) Garantir os serviços ligados** (geralmente já estão):
`Winmgmt` (Instrumentação de Gerenciamento do Windows) e `RpcSs` (RPC).

> **Por que DCOM e não WinRM?** O CentralTI usa o caminho clássico (DCOM/RPC),
> o mesmo do `Get-WmiObject`, que normalmente já está disponível na rede —
> **não** é preciso habilitar/configurar WinRM.

**Teste rápido** (de outra máquina, como admin):

```powershell
Get-CimInstance -ComputerName NOME_DA_MAQUINA Win32_OperatingSystem -SessionOption (New-CimSessionOption -Protocol Dcom)
```

Se retornar dados, a telemetria do CentralTI vai funcionar.

---

## 3. Ações remotas (reiniciar / desligar / mensagem)

Usam `shutdown.exe` e `msg.exe` sobre RPC. Requisitos:

- A mesma **conta administradora** na máquina remota (item 2a).
- Firewall liberando o grupo **"Compartilhamento de Arquivos e Impressoras"**
  (RPC / portas 135 + dinâmicas):

```powershell
netsh advfirewall firewall set rule group="Compartilhamento de Arquivos e Impressoras" new enable=yes
```

- Para a **mensagem na tela** (`msg.exe`), o destino precisa aceitar mensagens:
  registro `HKLM\SYSTEM\CurrentControlSet\Control\Terminal Server` →
  `AllowRemoteRPC = 1`.

---

## 4. Tela remota — servidor VNC

A tela ao vivo precisa de um **servidor VNC** rodando na máquina-alvo. O
CentralTI é o **cliente** (visualizador) — ele não instala servidor.

### Opções de servidor VNC (Windows)

| Servidor     | Observação                                          |
| ------------ | --------------------------------------------------- |
| **TightVNC** | Grátis, leve, popular. Servidor + senha.            |
| **UltraVNC** | Grátis, recursos extras (transferência de arquivo). |
| **TigerVNC** | Grátis, open source.                                |

### Configuração típica

1. Instale o servidor VNC na máquina-alvo.
2. Defina uma **senha de VNC** (de preferência a mesma padrão para a frota,
   para facilitar; ou cadastre individual no CentralTI).
3. Garanta a **porta** (padrão **5900**) liberada no firewall:
   ```powershell
   netsh advfirewall firewall add rule name="VNC 5900" dir=in action=allow protocol=TCP localport=5900
   ```
4. No CentralTI, ao cadastrar a máquina, preencha **Host** (IP/nome),
   **Porta VNC** (se diferente de 5900) e **Senha VNC**.

> A senha de VNC é guardada **criptografada** no CentralTI (DPAPI).
> Se não preencher, o app pede a senha na hora de conectar.

### Para apenas VER (sem controlar)

Alguns servidores permitem modo somente-visualização. Se quiser só acompanhar a
tela sem mexer, configure o servidor como _view-only_ — útil para um painel de
acompanhamento.

---

## Checklist rápido por máquina

- [ ] Ping liberado (ICMP)
- [ ] Conta do CentralTI é admin na máquina
- [ ] Firewall: WMI + Compartilhamento de Arquivos e Impressoras liberados
- [ ] Servidor VNC instalado, com senha e porta 5900 liberada
- [ ] Máquina cadastrada no CentralTI com Host (e Porta/Senha VNC)

Feito isso, a máquina aparece **online**, com **telemetria**, aceita **ações
remotas** e abre a **tela ao vivo**.
