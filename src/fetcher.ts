import * as TonVoteSdk from "ton-vote-contracts-sdk";
import { TonClient, TonClient4 } from "ton";
import { State } from "./state";
import { MetadataArgs, DaoRoles, ReleaseMode, VotingPowerStrategyType } from "ton-vote-contracts-sdk";
import { DaosData, NftHolders, ProposalsWithMissingData, ProposalsByState, ProposalsData, ProposalFetchingErrorReason, FetcherStatus, ProposalState, OperatingValidatorsInfo } from "./types";
import dotenv from 'dotenv';
import _ from 'lodash';
import { getOrderedDaosByPriority, getProposalState, isValidAddress, processInBatches, replacer, reviver, sendNotification, getAllNftHolders } from "./helpers";
import fs from 'fs';
import {log, error} from './logger';
import fetch from 'node-fetch';
import { getConfigProposalResults } from "./validators/validators-config";

dotenv.config();

const BATCH_SIZE = 1;
const PROPOSAL_BATCH_SIZE = 50;
const PROPOSALS_VOTING_DATA_BATCH_SIZE = 1;
// const PROPOSAL_METADATA_BATCH_SIZE = 50;

const RELEASE_MODE = Number(process.env.RELEASE_MODE) as ReleaseMode

const TON_VOTE_DB_PATH = process.env.TON_VOTE_DB_PATH || '/tmp/ton-vote-db'
const TON_CLIENT_V2_ENDPOINT = process.env.TON_CLIENT_V2_ENDPOINT
const DAOS_DB_FILENAME = 'daos.json'
const OPERATING_VALIDATORS_ENDPOINT = 'https://single-nominator-backend.herokuapp.com/operatingValidatorsBalance';

if (!fs.existsSync(TON_VOTE_DB_PATH)) {
    fs.mkdirSync(TON_VOTE_DB_PATH);
    log(`каталог ${TON_VOTE_DB_PATH} успешно создан`);
}

export class Fetcher {

    private client!: TonClient;
    private client4!: TonClient4;
    private state: State;
    private fetchUpdate: {[proposalAddress: string]: number} = {};
    private proposalsByState: ProposalsByState = {pending: new Set(), active: new Set(), ended: new Set()};

    private daosData: DaosData = { nextDaoId: 0, daos: new Map() };
    private proposalsData: ProposalsData = new Map();
    private nftHolders: NftHolders = {};
    private operatingValidatorsInfo: OperatingValidatorsInfo = {};

    private proposalsWithMissingData: ProposalsWithMissingData = {};

    private status: FetcherStatus = 'Инициализация';
    private hasNewDaos: boolean = false;
    private hasNewEndedProposals: boolean = false;

    constructor(state: State) {
        this.state = state;
    }

    async init() {
      const maxRetries = 10;
      let attempt = 0;
  
      while (attempt < maxRetries) {
          try {
              attempt++;
              await sendNotification('Сервер кэша Голос запущен');        
  
              // Initialize TonClient
              // this.client = new TonClient({ endpoint: 'http://107.6.173.98/1/mainnet/toncenter-api-v2/jsonRPC' });
            //   this.client = new TonClient({ endpoint: 'https://toncenter.com/api/v2/jsonRPC' });
              this.client = TON_CLIENT_V2_ENDPOINT ? new TonClient({ endpoint: TON_CLIENT_V2_ENDPOINT }) : await TonVoteSdk.getClientV2();
               log(`client v2 provider: ${this.client.parameters.endpoint}`);
  
              // Set up the V4 client endpoint
              const endpointV4 = "https://mainnet-v4.tonhubapi.com"; 
              this.client4 = new TonClient4({ endpoint: endpointV4, timeout: 15000 });
  
              // Log masterchain info to confirm connection
              log(`starting with masterchainInfo: ${JSON.stringify(await this.client.getMasterchainInfo())}`);
  
              // Update registry and state
              await this.updateRegistry();
              this.readLocalDb();        
              this.updateProposalsByStateFromExistingData();
  
               log(`инициализация завершена успешно на попытке ${attempt}`);
              break;  // Exit the loop if init is successful
          } catch (err) {
              error(`попытка инициализации ${attempt} не удалась: ${err}`);
              if (attempt < maxRetries) {
                  log(`Повторная инициализация через 5 секунд...`);
                  await TonVoteSdk.sleep(5000);
              } else {
                  error(`Все ${maxRetries} попыток инициализации не удаллись`);
                  throw err;
              }
          }
      }
  }
  
  readLocalDb() {
    // Initialize with empty data structures
    let foundDaosFile = false;

    try {
      const fileNames = fs.readdirSync(TON_VOTE_DB_PATH);
      
      fileNames.forEach((fileName) => {
        const filePath = `${TON_VOTE_DB_PATH}/${fileName}`;
        
        // Handle each file individually - if one fails, continue with others
        try {
          const fileContents = fs.readFileSync(filePath, 'utf8');
          const jsonData = JSON.parse(fileContents, reviver);
    
          if (fileName === DAOS_DB_FILENAME) {
            foundDaosFile = true;
            log(`Извлечены данные DAO из ${fileName}`);
            
            // Convert the restored data back to the proper Map structure
            if (jsonData && jsonData.daos) {
              this.daosData = {
                nextDaoId: jsonData.nextDaoId || 0,
                daos: new Map(Object.entries(jsonData.daos))
              };
            }
          } else {
            log(`Извлечены данные предложения из ${fileName}`);
            this.proposalsData.set(fileName.replace('.json', ''), jsonData);
          }

        } catch (fileErr) {
          error(`Ошибка чтения или парсинга файла ${fileName}: ${fileErr}`);
          // Continue processing other files even if this one fails
        }
      });
      
    } catch (dirErr) {
      error(`Ошибка чтения каталога: ${dirErr}`);
      // Directory doesn't exist or can't be read - will use default empty data
    }

    // Ensure we have proper DAOs data structure even if no file was found or loaded
    if (!foundDaosFile) {
      log(`Файл DAO не найден, инициализация пустыми данными`);
      this.daosData = { nextDaoId: 0, daos: new Map() };
    }

    this.state.setProposalsData(this.proposalsData);
    this.state.setDaosData(this.daosData);                        
}

    updateProposalsByStateFromExistingData() {
        log(`Обновление категорий предложений из существующих данных начато`);
        
        // Iterate through all existing proposals and categorize them
        for (const [proposalAddress, proposalData] of this.proposalsData) {
            if (!proposalData.metadata) {
                log(`Неожиданная ошибка: не найдены метаданные для предложения ${proposalAddress}`);
                continue;
            }
            
            let proposalState = getProposalState(proposalAddress, proposalData.metadata);
            
            if (proposalState === ProposalState.ожидание) {
                this.proposalsByState.pending.add(proposalAddress);
            } else if (proposalState === ProposalState.активно) {
                this.proposalsByState.active.add(proposalAddress);
            } else if (proposalState === ProposalState.завершено) {
                this.proposalsByState.ended.add(proposalAddress);
            }
            
            this.fetchUpdate[proposalAddress] = Date.now();
        }
        
        log(`Категории предложений инициализированы: ожидание=${this.proposalsByState.pending.size}, активно=${this.proposalsByState.active.size}, завершено=${this.proposalsByState.ended.size}`);
    }

    async updateRegistry() {

        const registry = await TonVoteSdk.getRegistry(this.client, RELEASE_MODE);
        log(`реестр: ${registry}`);
        
        if (!registry)         throw('Разверните реестр перед запуском сервера кэша Голос');
        
        this.state.setRegistry(registry);
    }

    getState() {
        this.daosData = _.cloneDeep(this.state.getDaosData());
        this.proposalsData = _.cloneDeep(this.state.getProposalsData());
        this.nftHolders = _.cloneDeep(this.state.getNftHolders());
        this.operatingValidatorsInfo = _.cloneDeep(this.state.getOperatingValidatorsInfo());
    }

    async setState() {
        this.state.setDaosData(this.daosData);
        this.state.setProposalsData(this.proposalsData);
        this.state.setNftHolders(this.nftHolders); 
        this.state.setOperatingValidatorsInfo(this.operatingValidatorsInfo); 
        this.state.setUpdateTime()
    }

    async fetchNewDaos() {
        
        log(`Загрузка новых DAO начата`);
        
        log(`daosData.nextDaoId = ${this.daosData.nextDaoId}`);
        
        let newDaos = await TonVoteSdk.getDaos(this.client, RELEASE_MODE, this.daosData.nextDaoId, BATCH_SIZE);
        
        if (newDaos.daoAddresses.length == 0) { 
            log(`Новых DAO не найдено, пропускаем загрузку`);
            return;
        }

        log(`Будет добавлено ${newDaos.daoAddresses.length} новых DAO: ${newDaos.daoAddresses}`);
        this.hasNewDaos = true; // Set flag when new DAOs are found

        const batchSize = BATCH_SIZE; 
        const daos = newDaos.daoAddresses;
        const chunks = [];
        for (let i = 0; i < daos.length; i += batchSize) {
          chunks.push(daos.slice(i, i + batchSize));
        }
        
        for (const chunk of chunks) {
          await Promise.all(chunk.map(async (daoAddress) => {
            const daoState = await TonVoteSdk.getDaoState(this.client, daoAddress);
            const metadataArgs = await TonVoteSdk.getDaoMetadata(this.client, daoState.metadata);
            
            log(`Вставка данных DAO для адреса ${daoAddress}`);
            
            this.daosData.daos.set(daoAddress, {
              daoAddress: daoAddress,
              daoId: daoState.daoIndex,
              daoMetadata: {metadataAddress: daoState.metadata, metadataArgs: metadataArgs},
              daoRoles: {owner: daoState.owner, proposalOwner: daoState.proposalOwner},
              nextProposalId: 0,
              daoProposals: []
            });
          }));
        
            const sortedDaos = new Map<string, {
                daoAddress: string,
                daoId: number,
                daoMetadata: {metadataAddress: string, metadataArgs: MetadataArgs},
                daoRoles: DaoRoles,
                nextProposalId: number,
                daoProposals: string[]
            }>(Array.from(this.daosData.daos.entries()).sort((a, b) => a[1].daoId - b[1].daoId));

            const orderedDaosFromFile: string[] = await getOrderedDaosByPriority();
            
            let mergedDaosData: DaosData = {nextDaoId: newDaos.endDaoId, daos: new Map()};
            for (const key of orderedDaosFromFile) {
            if (sortedDaos.has(key)) {
                mergedDaosData.daos.set(key, sortedDaos.get(key)!);
                sortedDaos.delete(key);
            }
            }
        
            for (const [key, value] of sortedDaos) {
            mergedDaosData.daos.set(key, value);
            }
                
            this.daosData.daos = mergedDaosData.daos;
            this.daosData.nextDaoId = mergedDaosData.nextDaoId;
            
        }

        this.writeDaosToDb();
    }

    async fetchNewProposals() {

        log(`Загрузка новых предложений начата`);

        const daos = Array.from(this.daosData.daos.entries());
        const daoBatchSize = PROPOSAL_BATCH_SIZE;
        const daoBatches = [];
        
        for (let i = 0; i < daos.length; i += daoBatchSize) {
            daoBatches.push(daos.slice(i, i + daoBatchSize));
        }
        
        for (const daoBatch of daoBatches) {
            
            await Promise.all(daoBatch.map(async ([daoAddress, daoData]) => {
                
                log(`Загрузка новых предложений для DAO ${daoAddress}`);
                const newProposals = await TonVoteSdk.getDaoProposals(this.client, daoAddress, daoData.nextProposalId, BATCH_SIZE, 'asc');
                
                if (newProposals.proposalAddresses && newProposals.proposalAddresses.length > 0) {
                    
                    log(`DAO по адресу ${daoAddress}: ${newProposals.proposalAddresses?.length} новых предложений: ${JSON.stringify(newProposals)}`);
                    const allPromises: Promise<void>[] = [];
                    const chunks = [];
                    const proposalAddresses = newProposals.proposalAddresses;
                    const batchSize = BATCH_SIZE;
                    
                    for (let i = 0; i < proposalAddresses.length; i += batchSize) {
                        chunks.push(proposalAddresses.slice(i, i + batchSize));
                    }
        
                    for (const chunk of chunks) {
                        chunk.forEach(proposalAddress => {

                            // handle case of proposal loaded from json
                            if (this.proposalsData.has(proposalAddress)) {
                                this.fetchUpdate[proposalAddress] = Date.now();
                                let proposalState = getProposalState(proposalAddress, this.proposalsData.get(proposalAddress)?.metadata!)                                
                                if (proposalState == ProposalState.ожидание) this.proposalsByState.pending = this.proposalsByState.pending.add(proposalAddress);
                                else if (proposalState == ProposalState.активно) this.proposalsByState.active = this.proposalsByState.active.add(proposalAddress);
                                else if (proposalState == ProposalState.завершено) this.proposalsByState.ended = this.proposalsByState.ended.add(proposalAddress);                                
                                return;
                            }
                            
                            if (this.status != 'Инициализация') sendNotification(`создано новое предложение ${proposalAddress}`);

                            const promise = (async () => {
                                log(`Загрузка данных из предложения по адресу ${proposalAddress}`);
                                const proposalMetadata = await TonVoteSdk.getProposalMetadata(this.client, this.client4, proposalAddress);
                                this.proposalsData.set(proposalAddress, {
                                    daoAddress: daoAddress,
                                    proposalAddress: proposalAddress,
                                    metadata: proposalMetadata
                                });

                                this.proposalsByState.pending = this.proposalsByState.pending.add(proposalAddress);

                                if (!(proposalAddress in this.proposalsWithMissingData)) this.proposalsWithMissingData[proposalAddress] = new Set();
                                this.proposalsWithMissingData[proposalAddress].add(proposalMetadata.votingPowerStrategies[0].type);

                            })();

                            allPromises.push(promise);
                        });

                        await Promise.all(allPromises);
                    }

                    daoData.nextProposalId = newProposals.endProposalId;
                    const sortedProposals = newProposals.proposalAddresses!.sort((a, b) => this.proposalsData.get(b)?.metadata.id! - this.proposalsData.get(a)?.metadata.id!);
                    daoData.daoProposals = [...daoData.daoProposals, ...sortedProposals];
                    this.daosData.daos.set(daoAddress, daoData);
                
                } else {
                    log(`Новых предложений не найдено для DAO по адресу ${daoAddress}`);
                }

            }));
            // await TonVoteSdk.sleep(2000);
        }               
    }

    updateProposalsState() {

        log(`Обновление категорий предложений начато`);

        const now = Date.now() / 1000;

        this.proposalsByState.pending.forEach(proposalAddress => {
            
            const metadata = this.proposalsData.get(proposalAddress)?.metadata;

            if (!metadata) {
                log(`Неожиданная ошибка: не найдены метаданные для предложения ${proposalAddress}`);
                return;                
            }

            if (metadata.proposalStartTime <= now && metadata.proposalEndTime >= now) {                
                this.proposalsByState.active.add(proposalAddress);
                this.proposalsByState.pending.delete(proposalAddress);
                log(`предложение ${proposalAddress} перемещено в активные`);
            }

            else if (metadata.proposalStartTime <= now && metadata.proposalEndTime <= now) {
                this.proposalsByState.ended.add(proposalAddress);
                this.proposalsByState.pending.delete(proposalAddress);
                log(`предложение ${proposalAddress} перемещено в завершённые`);
                this.hasNewEndedProposals = true; // Set flag when proposal moves to ended
            }
        }); 

        this.proposalsByState.active.forEach(proposalAddress => {

            const metadata = this.proposalsData.get(proposalAddress)?.metadata;

            if (!metadata) {
                log(`Неожиданная ошибка: не найдены метаданные для предложения ${proposalAddress}`);
                return;                
            }

            if (metadata.proposalStartTime <= now && metadata.proposalEndTime <= now) {
                this.proposalsByState.ended.add(proposalAddress);
                this.proposalsByState.active.delete(proposalAddress);
                log(`Предложение ${proposalAddress} перемещено в завершённые`);
                this.hasNewEndedProposals = true; // Set flag when proposal moves to ended
            }

        });         

        console.log({pending: this.proposalsByState.pending, active: this.proposalsByState.active, ended: this.proposalsByState.ended});

    }    
    
    async fetchMissingData() {
        
        log(`Загрузка недостающих данных начата`);
               
        for (const proposalAddr in this.proposalsWithMissingData) {
            log(`Загрузка недостающих данных для предложения ${proposalAddr}`);

            const nextValue = this.proposalsWithMissingData[proposalAddr].values().next().value;
            const votingPowerStrategyType = Number(nextValue) as VotingPowerStrategyType;
            let proposalData = this.proposalsData.get(proposalAddr);
        
            switch (votingPowerStrategyType) {

                case VotingPowerStrategyType.NftCcollection:
                case VotingPowerStrategyType.NftCcollection_1Wallet1Vote:

                    if (!(proposalAddr in this.nftHolders)) {
                        try {
                            log(`Загрузка данных NFT для предложения ${proposalAddr}`);
                            this.nftHolders[proposalAddr] = await getAllNftHolders(this.client4, proposalData!.metadata);
                        } catch (error) {
                            log(`Не удалось загрузить NFT для предложения ${proposalAddr}: ${error}`);
                            proposalData!.fetchErrorReason = ProposalFetchingErrorReason.ОШИБКА_NFT;
                            this.proposalsData.set(proposalAddr, proposalData!);
                            continue;
                        }
                    } else {
                        log(`Данные NFT уже есть в nftHolder, пропускаем загрузку для предложения ${proposalAddr}`);
                    }
                
                    break;

                case VotingPowerStrategyType.TonBalanceWithValidators:
                    let response = await fetch(OPERATING_VALIDATORS_ENDPOINT, {timeout: 60000});                    
                    const res = await response.json();
                    
                    const addressKeys = Object.keys(res).filter((key) => isValidAddress(key));
                    
                    const addressObjects: any = {};
                    addressKeys.forEach((key) => {
                      addressObjects[key] = res[key];
                    });
                                                              
                    this.operatingValidatorsInfo[proposalAddr] = addressObjects;
                    break;

                default:
                    log(`Пропускаем неизвестный тип недостающих данных: ${votingPowerStrategyType}`);
                    
            }
            
            // await TonVoteSdk.sleep(2000);

            log(`Удаление ${proposalAddr} из proposalsWithMissingData ...`);
            
            this.proposalsWithMissingData[proposalAddr].delete(nextValue!);            
            if (this.proposalsWithMissingData[proposalAddr].size == 0) delete this.proposalsWithMissingData[proposalAddr];

            log(`ProposalsWithMissingData: ${JSON.stringify(this.proposalsWithMissingData)}`);
            
        }

        log(`Загрузка недостающих данных завершена`);
    }

    // async fetchValidatorsProposalData(proposalData: SingleProposalData) {
    //     const res = await getConfigProposalResults(this.client4, proposalData);
    //     return res;
    // }
   
    // TODO: handle ended proposal separately
    async fetchProposalsVotingData() {

        log(`Загрузка данных голосования предложений начата`);

        await processInBatches([...this.proposalsByState.active, ...this.proposalsByState.ended], PROPOSALS_VOTING_DATA_BATCH_SIZE, async (proposalAddr: string) => {
        
            if (this.proposalsByState.ended.has(proposalAddr) && (proposalAddr in this.fetchUpdate)) {
                // log(`Proposal ${proposalAddr} was ended and already fetched, skipping`);
                return;
            }

            log(`Загрузка данных голосования для предложения ${proposalAddr}`);

            let proposalData = this.proposalsData.get(proposalAddr);

            if (!proposalData) {
                log(`Неожиданная ошибка: предложение ${proposalAddr} не найдено в proposalData`);
                return;
            }
            
            if (proposalData.metadata.votingPowerStrategies.length && proposalData.metadata.votingPowerStrategies[0].type == VotingPowerStrategyType.ValidatorsVote) {
                log(`Загрузка данных голосования валидаторов для предложения ${proposalAddr}`);
                await getConfigProposalResults(this.client4, proposalData);
                // const validatorsVotingData = await this.fetchValidatorsProposalData(proposalData.metadata, proposalData);
                
                // if (!validatorsVotingData || !(Object.keys(validatorsVotingData).length) ) return;
                // proposalData.validatorsVotingData = validatorsVotingData;
                // this.proposalsData.set(proposalAddr, proposalData!);
                return;
            }

            let proposalVotingData = proposalData!.votingData;

            if (proposalData!.fetchErrorReason != undefined) {
                log(`Не все данные для предложения ${proposalAddr} загружены корректно, ошибка загрузки (${proposalData!.fetchErrorReason} найдена), пропускаем обновление данных голосования`);
                return;
            }

            if (!proposalVotingData) {
                proposalVotingData = {
                    txData: {allTxns: [], maxLt: undefined},
                    votingPower: {},
                    votes: {},
                    proposalResult: {yes: 0, no: 0, abstain: 0, totalWeights: '0'}
                }
            }
            
            log(`Загрузка транзакций для предложения ${proposalAddr}`);
            const newTx = await TonVoteSdk.getTransactions(this.client, proposalAddr, proposalVotingData.txData.maxLt);

            if (newTx.maxLt == proposalVotingData.txData.maxLt) {
                log(`Нечего загружать для предложения по адресу ${proposalAddr}`);
                this.fetchUpdate[proposalAddr] = Date.now();
                return;
            }
            
            newTx.allTxns = [...newTx.allTxns, ...proposalVotingData.txData.allTxns]
            // TODO: getAllVotes - use only new tx not all of them
            let newVotes = TonVoteSdk.getAllVotes(newTx.allTxns, proposalData.metadata);
                        
            let newVotingPower = await TonVoteSdk.getVotingPower(
                this.client4, 
                proposalData.metadata, 
                newTx.allTxns, 
                proposalVotingData.votingPower, 
                proposalData.metadata.votingPowerStrategies[0].type, 
                this.nftHolders[proposalAddr], 
                this.operatingValidatorsInfo[proposalAddr]);

            let newProposalResults = TonVoteSdk.getCurrentResults(newTx.allTxns, newVotingPower, proposalData.metadata);

            proposalVotingData.proposalResult = newProposalResults;
            proposalVotingData.txData = newTx;
            proposalVotingData.votes = newVotes;
            proposalVotingData.votingPower = newVotingPower;

            proposalData.votingData = proposalVotingData;
            this.proposalsData.set(proposalAddr, proposalData!);

            log(`установка новых данных предложения для предложения ${proposalAddr}`);

            if (this.proposalsByState.ended.has(proposalAddr)) {
                const filePath = TON_VOTE_DB_PATH + `/${proposalAddr}.json`;
                const jsonString = JSON.stringify(proposalData, replacer);

                fs.writeFileSync(filePath, jsonString);
            
              log(`успешно сохранены данные в ${filePath}`);
            }
            
            this.fetchUpdate[proposalAddr] = Date.now();
            return;
        });

        log(`Загрузка данных голосования предложений завершена`);
    }

    writeEndedProposalToDb() {
        // Only write if there are new ended proposals
        if (!this.hasNewEndedProposals) {
            return;
        }
        
        log(`Запись завершённых предложений в базу начата`);
        
        [...this.proposalsByState.ended].map(proposalAddr => {

            // if (proposalAddr in this.fetchUpdate) return;

            let proposalData = this.proposalsData.get(proposalAddr);

            if (this.proposalsByState.ended.has(proposalAddr)) {
                const filePath = TON_VOTE_DB_PATH + `/${proposalAddr}.json`;
                const jsonString = JSON.stringify(proposalData, replacer);

                fs.writeFileSync(filePath, jsonString);
            
              log(`successfully saved json data at ${filePath}`);
            }
            
            this.fetchUpdate[proposalAddr] = Date.now();

        });

        // Reset flag after successful write
        this.hasNewEndedProposals = false;
    }

    writeDaosToDb() {
        // Only write if there are new DAOs
        if (!this.hasNewDaos) {
            return;
        }
        
        log(`Запись DAO в базу начата`);
        
        try {
            // Convert Map to Object for JSON serialization
            const daosForJson = {
                nextDaoId: this.daosData.nextDaoId,
                daos: Object.fromEntries(this.daosData.daos)
            };
            
            const filePath = `${TON_VOTE_DB_PATH}/${DAOS_DB_FILENAME}`;
            const jsonString = JSON.stringify(daosForJson, replacer);
            
            fs.writeFileSync(filePath, jsonString);
            
            log(`успешно сохранены данные DAO в ${filePath}`);
            
            // Reset flag after successful write
            this.hasNewDaos = false;
        } catch (err) {
            error(`Ошибка записи DAO в файл: ${err}`);
        }
    }

    updateDaosSortingScore() {
      
        this.daosData.daos.forEach((dao) => {
            let sortingScore = 0;
            let emaSortingScore = 0;
            const alpha = 0.1;
            // num voters * log(total weight) * 
            for (const proposal of dao.daoProposals) {
                const proposalData = this.proposalsData.get(proposal);
                if (!proposalData) continue;
                const votingData = proposalData!.votingData!;
                if (!votingData) continue;
                const totalWeights = Number(votingData.proposalResult.totalWeights);
                let lastTxTime = proposalData.votingData?.txData.allTxns[0].now;
                if (!lastTxTime) continue;
                sortingScore = Math.log10(totalWeights) * Object.keys(votingData.votes).length * (Date.now() - lastTxTime);
                emaSortingScore = emaSortingScore + alpha * (sortingScore - emaSortingScore);
              }
              
            // res *= * ~ 1 / log (now - last_proposal_timestamp)
            // create_dao_date
        });

    }

    async run() {

        try {
            
            const startTime = Date.now();

            await this.fetchNewDaos();
                        
            await this.fetchNewProposals();

            this.updateProposalsState();

            await this.fetchMissingData();

            await this.fetchProposalsVotingData();
            
            this.writeEndedProposalToDb();

            this.writeDaosToDb();
            this.setState();

            log(`Статистика: ${this.daosData.daos.size} DAO, ${this.proposalsData.size} предложений`);
            log(`Завершено за ${(Date.now()-startTime)/1000} секунд`); 
            log(`------------------------------------------------------------`);    
            
            this.status = 'Синхронизирован';

        } catch (err) {

            this.status = 'Ошибка';
            error(`неожиданная ошибка: ${(err as Error).stack}`);
            await sendNotification(`неожиданная ошибка: ${(err as Error).stack}`);
            log(`[Error] ------------------------------------------------------------`);                       
            
            // this.writeEndedProposalToDb();            
            // this.setState();

            // console.log('sleep for 1 min');            
            // TonVoteSdk.sleep(1 * 60 * 1000);
            // this.client = await TonVoteSdk.getClientV2();
            // this.client4 = await TonVoteSdk.getClientV4();

            // this.client = new TonClient({endpoint: 'https://mainnet.tonhubapi.com/jsonRPC'}); 
            // this.client4 = await TonVoteSdk.getClientV4("https://mainnet-v4.tonhubapi.com");

            console.log(`client v2 provider: ${this.client.parameters.endpoint}`);
            
        }
    }

    getFetchUpdateTime(proposalAddress: string) {
        return this.fetchUpdate[proposalAddress];
    }

    getProposalsWithMissingData() {
        return this.proposalsWithMissingData;
    }

    getStatus() {
        return this.status;
    }

    getProposalsByState() {
        return this.proposalsByState;
    }

}
