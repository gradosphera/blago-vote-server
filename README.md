# blago-vote-server — Кэш-сервер платформы Голос

Сервер кэширования для платформы децентрализованного голосования **Голос** (blago-vote), созданной для ДАО Градосфера в блокчейне TON.

- [Смарт-контракты Голос](https://github.com/gradosphera/blago-vote-contracts)
- [SDK для взаимодействия с контрактами Голос](https://github.com/gradosphera/blago-vote-contracts-sdk)
- [Платформа Голос](https://github.com/gradosphera/blago-vote)
- [Кэш-сервер Голос](https://github.com/gradosphera/blago-vote-server)

---

## Описание

[**Голос**](https://tonviewer.com/EQDExlp6EjkVN-OJ1ZcGLEYlITaold5ytBP3e8g6g_BIRaZX) — полностью децентрализованная, автономная и надёжная платформа для голосования ДАО Градосфера, созданная в блокчейне TON. Архитектура системы вдохновлена [snapshot.org](https://snapshot.org) — стандартом де-факто для управления ДАО в экосистеме EVM, который используют Uniswap, Sushi, Aave, Arbitrum и другие.

blago-vote-server действует как сервер кэширования, получая данные из [контрактов](https://github.com/gradosphera/blago-vote-contracts) Голос и обслуживая их для [интерфейса](https://github.com/gradosphera/blago-vote) с целью улучшения пользовательского опыта.

Хотя интерфейс можно использовать без кэш-сервера, это приведёт к более медленной загрузке данных и, как следствие, к менее оптимальному пользовательскому опыту.

## Как работает кэш-сервер

Кэш-сервер периодически получает и обновляет данные из контрактов Голос с использованием SDK [blago-vote-contracts-sdk](https://github.com/gradosphera/blago-vote-contracts-sdk). Получение данных происходит в несколько этапов:

1. Сначала сервер обновляет список зарегистрированных DAO и проверяет, не появились ли новые DAO с момента последнего обновления. Для каждого нового DAO сервер обновляет список связанных с ним предложений.

2. Затем сервер получает все необходимые данные из контрактов для каждого нового предложения: ID, владелец, название, описание, метаданные, система голосования и стратегия силы голоса.

3. Наконец, сервер обновляет данные голосования и результаты для каждого предложения. Это включает информацию о списке избирателей и их силе голоса, поданных голосах и итоговых результатах голосования.

Кэшируя эти данные и периодически обновляя их, сервер кэширования обеспечивает быстрый доступ к информации для интерфейса, улучшая общий пользовательский опыт.

## API

Кэш-сервер предоставляет следующие конечные точки:

- **production** — `https://api.gradosphera.org/`

### /daos

Возвращает список всех зарегистрированных DAO. Каждый DAO в списке — это объект, включающий:

- `daoAddress` — адрес контракта DAO
- `daoId` — уникальный ID DAO
- `daoMetadata` — метаданные DAO: название, логотип и другие
- `daoRoles` — у каждого DAO 2 роли:
  1. Владелец DAO: может изменять метаданные, обновлять владельцев и создавать новые предложения
  2. Публикатор предложений: может создавать новые предложения
- `nextProposalId` — ID следующего предложения, которое будет создано в DAO. Это инкрементируемый индекс, поэтому если у DAO 3 предложения, значение этого параметра будет 3
- `daoProposals` — список адресов всех предложений этого DAO. Размер списка должен быть равен nextProposalId

Пример: `https://api.gradosphera.org/daos`

```json
[{
  "daoAddress": "EQBXOjSadD0rTzWTESeHroy33SlcbqBkYSCmA02dEgMIcv0G",
  "daoId": 61,
  "daoMetadata": {
    "about": "{\"en\":\"test1\"}",
    "avatar": "https://www.orbs.com/assets/img/common/logo.png",
    "github": "",
    "hide": false,
    "name": "{\"en\":\"test\"}",
    "terms": "",
    "telegram": "",
    "website": "",
    "jetton": "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo",
    "nft": "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo"
  },
  "daoRoles": {
    "owner": "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo",
    "proposalOwner": "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo"
  },
  "nextProposalId": 0,
  "daoProposals": []
}]
```

### /dao/:daoAddress

Возвращает один DAO по адресу `daoAddress` в виде объекта. Формат возвращаемого объекта такой же, как у конечной точки `/daos`.

Пример: `https://api.gradosphera.org/dao/EQBXOjSadD0rTzWTESeHroy33SlcbqBkYSCmA02dEgMIcv0G`

```json
{
  "daoAddress": "EQBXOjSadD0rTzWTESeHroy33SlcbqBkYSCmA02dEgMIcv0G",
  "daoId": 61,
  "daoMetadata": {
    "about": "{\"en\":\"test1\"}",
    "avatar": "https://www.orbs.com/assets/img/common/logo.png",
    "github": "",
    "hide": false,
    "name": "{\"en\":\"test\"}",
    "terms": "",
    "telegram": "",
    "website": "",
    "jetton": "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo",
    "nft": "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo"
  },
  "daoRoles": {
    "owner": "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo",
    "proposalOwner": "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo"
  },
  "nextProposalId": 0,
  "daoProposals": []
}
```

### /numDaos

Возвращает количество зарегистрированных DAO.

Пример: `https://api.gradosphera.org/numDaos`

```json
62
```

### /proposal/:proposalAddress

Возвращает объект с информацией о контракте предложения по адресу `proposalAddress`.

- `daoAddress` — адрес DAO предложения
- `metadata` — метаданные предложения, включая ID, владельца и т.д.
- информация о голосовании:
  - `votingPower` — объект со всеми адресами избирателей как ключами и силой голоса каждого как значением
  - `votes` — объект с адресами избирателей как ключами и объектом с деталями голоса как значением. Детали включают временную метку, значение голоса и хэш
  - `proposalResult` — объект со всеми вариантами голосования (например: да, нет, воздержался) как ключами и процентом каждого варианта как значением. Результаты рассчитываются после подсчёта силы голоса всех избирателей. `totalWeight` также возвращается в этом объекте и представляет собой сумму силы голоса всех избирателей

Информацию о голосовании также можно рассчитать напрямую с помощью [contracts-sdk](https://github.com/gradosphera/blago-vote-contracts-sdk).

Пример: `https://api.gradosphera.org/proposal/EQBeHRBlsDK-2ZGlmRb7D_WwOY0gObuXrkRb-RC_TWI2Awll`

```json
{
  "daoAddress": "EQC0Bl4oJvhhR1RI54S5V9Lfu3b6SWaXwnLo73aJzzVZk-u1",
  "metadata": {
    "id": 0,
    "owner": "EQCuBHSMNsSmD7x6gruKBmTDRA9Y_Zvx0ipxoVcUOQs6RVD0",
    "mcSnapshotBlock": 29160010,
    "proposalStartTime": 1682858520,
    "proposalEndTime": 1683061200,
    "proposalSnapshotTime": 1682802000,
    "votingSystem": {
      "choices": [],
      "votingSystemType": -1
    },
    "votingPowerStrategy": 0,
    "title": "{\"en\":\"[TEMP CHECK] Aave V3 GHO Genesis Parameters\"}",
    "description": "{\"en\":\"Summary\\nThis Snapshot aims to solidify the community's preference around GHO's starting parameters for the V3 Ethereum facilitator.\\n\\n#Voting Options\\nGiven there is still some discussion around trade-offs between scalability and managing risk in terms of how aggressive the initial parameters should be, we believe it is best to take two options to Snapshot, option A as proposed by the ACI in consort with Chaos Labs, and option B as proposed initially by Aave Companies. The DAO's preference can then be expressed clearly.\\n\\nFor option A, the following parameters are proposed in line with the ACI and Chaos Labs' recommendations\"}",
    "jetton": "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c",
    "nft": "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c"
  },
  "votingPower": {
    "EQCBrRdawVLx66y2O7qYPqrFmd9jUCDbR8bXjC4m1SymwhnV": "134623266963",
    "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo": "48628402559"
  },
  "votes": {
    "EQCBrRdawVLx66y2O7qYPqrFmd9jUCDbR8bXjC4m1SymwhnV": {
      "timestamp": 1682858557,
      "vote": "Yes",
      "hash": "58842089638220384150921253370677077512108378741749551882068235187052030708536"
    },
    "EQDehfd8rzzlqsQlVNPf9_svoBcWJ3eRbz-eqgswjNEKRIwo": {
      "timestamp": 1683023632,
      "vote": "No",
      "hash": "74202196333700654773643909019249916464908037830610024502478413036130049971725"
    }
  },
  "proposalResult": {
    "yes": 73.46,
    "no": 26.54,
    "abstain": 0,
    "totalWeight": "183251669522"
  }
}
```

### /proposalNftHolders/:proposalAddress

Возвращает список всех держателей NFT для предложения по адресу `proposalAddress`.
Это актуально только для NFT-предложений, для не-NFT голосований возвращается пустой список.

Пример: `https://api.gradosphera.org/proposalNftHolders/EQCKxuCCdzhYXbovkecCODPQzuYi8iCHm5b2EsU6Ul-w9h2I`

```json
TBD
```

### /maxLt/:proposalAddress

Возвращает максимальный lt (logical time) для предложения по адресу `proposalAddress`.
maxLt представляет собой максимальное логическое время транзакций предложения.
Сервер периодически получает данные предложений, включая транзакции голосования, отправленные в контракт предложения. Каждая транзакция имеет lt, и maxLt представляет собой самую последнюю транзакцию. Этот API может помочь понять состояние синхронизации сервера. Например, очень старый maxLt может указывать на проблему синхронизации сервера, в этом случае клиент может получить данные напрямую из контракта с помощью SDK контрактов.

Пример: `https://api.gradosphera.org/maxLt/EQCKxuCCdzhYXbovkecCODPQzuYi8iCHm5b2EsU6Ul-w9h2I`

```json
"37448608000007"
```

### /proposalsWithMissingData

Когда создаётся новое NFT-предложение, сервер получает всех держателей NFT этой коллекции. Этот API возвращает набор NFT-предложений, для которых сервер ещё не получил данные о держателях NFT. Обычно этот набор должен быть пустым.

### /registry

Возвращает адрес контракта реестра. Контракт реестра используется для создания новых DAO путём отправки сообщения от владельца. См. репозиторий [контрактов](https://github.com/gradosphera/blago-vote-contracts) для получения дополнительной информации.

---

## Вклад

Мы ценим вашу помощь в улучшении платформы Голос. Если вы обнаружили ошибку или у вас есть идея для новой функции, пожалуйста, откройте новый issue или pull request в нашем [репозитории](https://github.com/gradosphera/blago-vote-server/issues).

При открытии issue пожалуйста, предоставьте как можно больше деталей об ошибке или запросе на новую функцию, включая шаги для воспроизведения проблемы и любые соответствующие логи или скриншоты.

---

## Связанные репозитории

- Интерфейс Голос: https://github.com/gradosphera/blago-vote
- Контракты Голос: https://github.com/gradosphera/blago-vote-contracts
- SDK контрактов Голос: https://github.com/gradosphera/blago-vote-contracts-sdk
