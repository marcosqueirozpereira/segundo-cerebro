# Segundo Cérebro (PWA)

App pessoal para anotar rápido (reuniões, insights, ideias, notas, tarefas), achar depois perguntando do seu jeito e ser lembrado na hora — com "Você fez? Feito / Adiar / Não fiz".

**App:** https://marcosqueirozpereira.github.io/segundo-cerebro/

## Como funciona
- **Frontend:** HTML + JS puro, sem build (`index.html`, `sw.js`, `manifest.webmanifest`). Instalável e offline.
- **Dados:** IndexedDB no aparelho (funciona offline) + Supabase (Postgres) para sincronizar celular e PC. Cada usuário só vê os próprios dados (RLS).
- **Busca:** local (instantânea) + busca de texto do Postgres em português, sem acentos e com radicais (`supabase-schema.sql`, função `search_items`).
- **Avisos com o app fechado:** `pg_cron` roda a cada minuto (`supabase-cron.sql`); se houver lembrete vencido, chama a Edge Function `lembretes` (`supabase-funcao-lembretes.ts`), que envia Web Push. As chaves VAPID são geradas pela própria função e guardadas na tabela `app_config` (sem acesso pela API).

- **IA (Gemini):** busca por sentido em PT/EN/ES com pgvector (`supabase-ia.sql`) e respostas que citam o trecho de origem; monta ata a partir de transcrição (Heelix, Whisper, Teams/Meet: .txt .md .srt .vtt .json). Edge Function `cerebro-ia` (`supabase-funcao-cerebro-ia.ts`, Verify JWT desligado) com o segredo `GEMINI_API_KEY`.
- **Atendimento confidencial:** tipo 🔒 que esconde o conteúdo em listas, busca e avisos até desbloquear com Face ID (ou senha); trava sozinho em 5 min e ao sair do app. Fica fora da IA, a não ser que seja ligado em Ajustes.

- **Casa:** compras, estoque e remédios (`casa.js`). São registros em `items` com tipo próprio (`compra`, `estoque`, `remedio`, `dose`) e conteúdo em `meta`; ficam fora das listas, da busca e da contagem de tarefas. Cada dose é um registro com `due`, criado até 14 dias à frente, e o aviso sai pelo mesmo caminho dos lembretes. O texto é genérico ("Hora do remédio"), a não ser que a pessoa ligue "Mostrar o nome no aviso".

## Arquivos
| Arquivo | O que é |
|---|---|
| `index.html` | app inteiro |
| `sw.js` | offline, push, botões "Feito/+1h" da notificação |
| `casa.js` | aba Casa: compras, estoque e remédios |
| `config.js` | URL do Supabase + chave publishable (pública por design) |
| `supabase.js` | supabase-js 2 (cópia local, para funcionar offline) |
| `supabase-*.sql`, `supabase-funcao-lembretes.ts`, `supabase-funcao-cerebro-ia.ts` | backend (já aplicado no projeto `segundo-cerebro`) |

## Instalar
- **iPhone:** abra no Safari → Compartilhar → *Adicionar à Tela de Início* → abra pelo ícone → Ajustes → **Ativar avisos**.
- **Android:** Chrome → ⋮ → *Instalar app* → Ajustes → **Ativar avisos**.

## Plano grátis do Supabase
Projeto pausa após 1 semana sem uso. Usando o app no dia a dia, não pausa.
