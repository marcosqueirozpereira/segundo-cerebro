# Segundo Cérebro (PWA)

App pessoal para anotar rápido (reuniões, insights, ideias, notas, tarefas), achar depois perguntando do seu jeito e ser lembrado na hora — com "Você fez? Feito / Adiar / Não fiz".

**App:** https://marcosqueirozpereira.github.io/segundo-cerebro/

## Como funciona
- **Frontend:** HTML + JS puro, sem build (`index.html`, `sw.js`, `manifest.webmanifest`). Instalável e offline.
- **Dados:** IndexedDB no aparelho (funciona offline) + Supabase (Postgres) para sincronizar celular e PC. Cada usuário só vê os próprios dados (RLS).
- **Busca:** local (instantânea) + busca de texto do Postgres em português, sem acentos e com radicais (`supabase-schema.sql`, função `search_items`).
- **Avisos com o app fechado:** `pg_cron` roda a cada minuto (`supabase-cron.sql`); se houver lembrete vencido, chama a Edge Function `lembretes` (`supabase-funcao-lembretes.ts`), que envia Web Push. As chaves VAPID são geradas pela própria função e guardadas na tabela `app_config` (sem acesso pela API).

## Arquivos
| Arquivo | O que é |
|---|---|
| `index.html` | app inteiro |
| `sw.js` | offline, push, botões "Feito/+1h" da notificação |
| `config.js` | URL do Supabase + chave publishable (pública por design) |
| `supabase.js` | supabase-js 2 (cópia local, para funcionar offline) |
| `supabase-*.sql`, `supabase-funcao-lembretes.ts` | backend (já aplicado no projeto `segundo-cerebro`) |

## Instalar
- **iPhone:** abra no Safari → Compartilhar → *Adicionar à Tela de Início* → abra pelo ícone → Ajustes → **Ativar avisos**.
- **Android:** Chrome → ⋮ → *Instalar app* → Ajustes → **Ativar avisos**.

## Plano grátis do Supabase
Projeto pausa após 1 semana sem uso. Usando o app no dia a dia, não pausa.
