import { List, Section, Cell, Placeholder } from '@telegram-apps/telegram-ui';

export function App() {
  return (
    <List>
      <Placeholder header="Nexus Digest" description="Каркас Mini App працює">
        <div style={{ fontSize: 64 }}>🗞</div>
      </Placeholder>
      <Section header="Статус" footer="Далі: API читалки (MA1) та екран дайджесту (MA2)">
        <Cell subtitle="React + Telegram UI + SDK">Каркас готовий ✅</Cell>
        <Cell subtitle="Тема підхоплюється з Telegram">Нативний вигляд</Cell>
      </Section>
    </List>
  );
}
